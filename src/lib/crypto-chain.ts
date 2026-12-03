/**
 * Reading the blockchains for payments sent straight to a seller's own wallet, and coin prices for quoting.
 *
 *  - Tron (USDT): TronGrid's account TRC-20 history, confirmed transfers only, for the official USDT contract.
 *  - Ethereum, BNB Smart Chain, Base (USDT/USDC): any standard JSON-RPC node the administrator sets. A transaction hash the
 *    buyer gives is checked directly; otherwise the token's Transfer events to the wallet are scanned from the block the
 *    request was made at.
 *  - Bitcoin: an Esplora-style service (mempool.space by default): the wallet's transactions and the chain height.
 *  - Prices: CoinGecko's simple price (an optional demo or pro key raises its limits).
 *
 * Each reader returns what it saw; deciding whether that pays a request is crypto-rules' job. Nothing here moves money.
 */
import type { Option } from "./crypto-rules";
import { sameAddress } from "./crypto-rules";

export type Seen = { txHash: string; valueBase: bigint; confirmations: number; final: boolean; at: Date | null };
export type ChainEnv = { tronApi: string; tronKey: string; rpc: Partial<Record<"ETH" | "BSC" | "BASE", string>>; btcApi: string };
type Fetch = typeof fetch;

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"; // Transfer(address,address,uint256)
const padAddr = (a: string) => `0x${a.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
const hexBig = (h: unknown) => (typeof h === "string" && /^0x[0-9a-f]*$/i.test(h) ? BigInt(h === "0x" ? 0 : h) : null);

async function getJson(f: Fetch, url: string, init?: RequestInit): Promise<unknown> {
  const ctrl = AbortSignal.timeout(15_000);
  const res = await f(url, { ...init, signal: ctrl, headers: { accept: "application/json", ...(init?.headers ?? {}) } });
  if (!res.ok) throw new Error(`The blockchain service answered ${res.status}`);
  return res.json();
}

async function rpc(f: Fetch, url: string, method: string, params: unknown[]): Promise<unknown> {
  const body = (await getJson(f, url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(`The blockchain node refused the request: ${String(body.error.message ?? "error").slice(0, 120)}`);
  return body.result;
}

/** Whether a network can be checked with the settings in place. */
export function canWatch(env: ChainEnv, network: Option["network"]): boolean {
  if (network === "TRX") return !!env.tronApi;
  if (network === "BTC") return !!env.btcApi;
  return !!env.rpc[network];
}

/** The current block number on an EVM network (where scanning starts for a new request). */
export async function evmHeight(env: ChainEnv, network: "ETH" | "BSC" | "BASE", f: Fetch = fetch): Promise<bigint> {
  const url = env.rpc[network]; if (!url) throw new Error("This network is not connected");
  const h = hexBig(await rpc(f, url, "eth_blockNumber", []));
  if (h == null) throw new Error("The blockchain node gave an unreadable block number");
  return h;
}

/** Token transfers to `to` in one EVM transaction, with its confirmations. Null when the transaction failed or is unknown. */
export async function evmTransfer(env: ChainEnv, o: Option, to: string, txHash: string, f: Fetch = fetch): Promise<Seen | null> {
  const url = env.rpc[o.network as "ETH"]; if (!url || !o.contract) return null;
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return null;
  const r = (await rpc(f, url, "eth_getTransactionReceipt", [txHash])) as { status?: string; blockNumber?: string; logs?: { address: string; topics: string[]; data: string }[] } | null;
  if (!r || r.status !== "0x1" || !r.blockNumber) return null;
  let value = 0n;
  for (const l of r.logs ?? []) {
    if (l.address?.toLowerCase() !== o.contract || l.topics?.[0]?.toLowerCase() !== TRANSFER_TOPIC || l.topics?.[2]?.toLowerCase() !== padAddr(to)) continue;
    value += hexBig(l.data) ?? 0n;
  }
  if (value === 0n) return null;
  const height = await evmHeight(env, o.network as "ETH", f);
  const conf = Number(height - hexBig(r.blockNumber)! + 1n);
  return { txHash: txHash.toLowerCase(), valueBase: value, confirmations: conf, final: conf >= o.confirmations, at: null };
}

/** Token transfers to `to` since `fromBlock` (at most the last 5,000 blocks, which most nodes allow in one query). */
export async function evmScan(env: ChainEnv, o: Option, to: string, fromBlock: bigint, f: Fetch = fetch): Promise<Seen[]> {
  const url = env.rpc[o.network as "ETH"]; if (!url || !o.contract) return [];
  const height = await evmHeight(env, o.network as "ETH", f);
  const start = fromBlock > height - 5000n ? fromBlock : height - 5000n;
  const logs = (await rpc(f, url, "eth_getLogs", [{ address: o.contract, fromBlock: `0x${start.toString(16)}`, toBlock: `0x${height.toString(16)}`, topics: [TRANSFER_TOPIC, null, padAddr(to)] }])) as { transactionHash: string; blockNumber: string; data: string; removed?: boolean }[];
  return (logs ?? []).filter((l) => !l.removed).map((l) => {
    const conf = Number(height - (hexBig(l.blockNumber) ?? height) + 1n);
    return { txHash: l.transactionHash.toLowerCase(), valueBase: hexBig(l.data) ?? 0n, confirmations: conf, final: conf >= o.confirmations, at: null };
  });
}

/** Confirmed USDT transfers to a Tron address since a time (TronGrid only lists them once the network has confirmed them). */
export async function tronScan(env: ChainEnv, o: Option, to: string, since: Date, f: Fetch = fetch): Promise<Seen[]> {
  if (!env.tronApi || !o.contract) return [];
  const u = new URL(`${env.tronApi.replace(/\/$/, "")}/v1/accounts/${encodeURIComponent(to)}/transactions/trc20`);
  u.searchParams.set("only_to", "true"); u.searchParams.set("only_confirmed", "true"); u.searchParams.set("limit", "200");
  u.searchParams.set("contract_address", o.contract); u.searchParams.set("min_timestamp", String(since.getTime() - 60_000));
  const body = (await getJson(f, u.toString(), { headers: env.tronKey ? { "TRON-PRO-API-KEY": env.tronKey } : {} })) as { data?: { transaction_id: string; value: string; to: string; block_timestamp: number; type?: string; token_info?: { address?: string } }[] };
  return (body.data ?? []).filter((t) => (t.type ?? "Transfer") === "Transfer" && t.token_info?.address === o.contract && sameAddress("TRX", t.to, to) && /^\d+$/.test(t.value))
    .map((t) => ({ txHash: t.transaction_id.toLowerCase(), valueBase: BigInt(t.value), confirmations: 1, final: true, at: new Date(t.block_timestamp) }));
}

/** Bitcoin received by an address in its recent transactions, with confirmations. */
export async function btcScan(env: ChainEnv, o: Option, to: string, f: Fetch = fetch): Promise<Seen[]> {
  if (!env.btcApi) return [];
  const base = env.btcApi.replace(/\/$/, "");
  const [txs, tipText] = await Promise.all([
    getJson(f, `${base}/address/${encodeURIComponent(to)}/txs`) as Promise<{ txid: string; status?: { confirmed?: boolean; block_height?: number; block_time?: number }; vout?: { scriptpubkey_address?: string; value?: number }[] }[]>,
    f(`${base}/blocks/tip/height`, { signal: AbortSignal.timeout(15_000) }).then((r) => (r.ok ? r.text() : "0")),
  ]);
  const tip = Number(tipText) || 0;
  return (txs ?? []).map((t) => {
    const value = (t.vout ?? []).filter((v) => v.scriptpubkey_address && sameAddress("BTC", v.scriptpubkey_address, to)).reduce((n, v) => n + BigInt(Math.round(v.value ?? 0)), 0n);
    const conf = t.status?.confirmed && t.status.block_height ? tip - t.status.block_height + 1 : 0;
    return { txHash: t.txid.toLowerCase(), valueBase: value, confirmations: Math.max(0, conf), final: conf >= o.confirmations, at: t.status?.block_time ? new Date(t.status.block_time * 1000) : null };
  }).filter((s) => s.valueBase > 0n);
}

// ---------- Prices ----------

const GECKO_ID: Record<string, string> = { USDT: "tether", USDC: "usd-coin", BTC: "bitcoin" };
const priceCache = new Map<string, { at: number; micro: bigint }>();

/**
 * The fiat price of one coin, in fiat minor units times 1,000,000 (so ₦1,598.12 per USDT is 159_812_000_000). Cached for a
 * minute. `key` is a CoinGecko demo key ("CG-…") or a pro key; the public service works without one, more slowly.
 */
export async function coinPriceMicro(asset: string, currency: string, key = "", f: Fetch = fetch, now = Date.now()): Promise<bigint> {
  const id = GECKO_ID[asset]; if (!id) throw new Error("This coin is not supported");
  const cacheKey = `${id}:${currency}`;
  const hit = priceCache.get(cacheKey);
  if (hit && now - hit.at < 60_000) return hit.micro;
  const pro = key && !key.startsWith("CG-") ? true : false;
  const base = pro ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  const u = `${base}/simple/price?ids=${id}&vs_currencies=${currency.toLowerCase()}&precision=full`;
  const body = (await getJson(f, u, { headers: key ? { [pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"]: key } : {} })) as Record<string, Record<string, number>>;
  const p = body?.[id]?.[currency.toLowerCase()];
  if (typeof p !== "number" || !(p > 0)) throw new Error("The price is not available right now. Try again in a minute.");
  // major units → minor units (×100) → ×1e6, kept exact to the micro-minor unit.
  const micro = BigInt(Math.round(p * 100 * 1_000_000));
  priceCache.set(cacheKey, { at: now, micro });
  return micro;
}
export const clearPriceCache = () => priceCache.clear();
