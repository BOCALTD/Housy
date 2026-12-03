import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { OPTIONS, addressProblem, fiatShare, fromBase, judgeAmount, optionByKey, optionFor, quoteAmount, toBase } from "../../src/lib/crypto-rules";
import { btcScan, clearPriceCache, coinPriceMicro, evmScan, evmTransfer, tronScan, type ChainEnv } from "../../src/lib/crypto-chain";
import { bushaSignatureOk, startConversion, transferMeaning, createBankRecipient, BushaError } from "../../src/lib/busha";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const env: ChainEnv = { tronApi: "https://tron.test", tronKey: "k", btcApi: "https://btc.test/api", rpc: { ETH: "https://eth.test", BASE: "https://base.test" } };

test("the accepted coins use the official contracts and the right decimals", () => {
  assert.equal(optionFor("USDT", "TRX")!.contract, "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
  assert.equal(optionFor("USDT", "ETH")!.contract, "0xdac17f958d2ee523a2206206994597c13d831ec7");
  assert.equal(optionFor("USDT", "BSC")!.decimals, 18);
  assert.equal(optionFor("USDC", "BASE")!.contract, "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
  assert.equal(optionFor("USDC", "ETH")!.contract, "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
  assert.equal(optionFor("BTC", "BTC")!.contract, null);
  assert.equal(new Set(OPTIONS.map((o) => o.key)).size, OPTIONS.length);
  // EVM contracts are stored in lower case (logs are compared in lower case).
  for (const o of OPTIONS) if (o.contract?.startsWith("0x")) assert.equal(o.contract, o.contract.toLowerCase());
});

test("an address for the wrong network is caught, in plain words", () => {
  assert.equal(addressProblem("TRX", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"), null);
  assert.match(addressProblem("TRX", "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913")!, /Tron address starts with T/);
  assert.equal(addressProblem("ETH", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"), null);
  assert.match(addressProblem("BASE", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t")!, /0x/);
  assert.equal(addressProblem("BTC", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"), null);
  assert.equal(addressProblem("BTC", "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"), null);
  assert.match(addressProblem("BTC", "0xabc")!, /Bitcoin address/);
  assert.match(addressProblem("ETH", "")!, /Enter the wallet address/);
});

test("amounts are exact in each coin's smallest unit", () => {
  assert.equal(toBase("1250.5", 6), 1_250_500_000n);
  assert.equal(toBase("1", 18), 10n ** 18n);
  assert.throws(() => toBase("1.1234567", 6), /at most 6 decimal/);
  assert.throws(() => toBase("1,000", 6), /Enter an amount/);
  assert.equal(fromBase(1_250_500_000n, 6), "1250.5");
  assert.equal(fromBase(12_000n, 8), "0.00012");
  assert.equal(fromBase(5n * 10n ** 18n, 18), "5");
});

test("a quote rounds up, then adds a small unique tail that tells payments apart", () => {
  const usdt = optionFor("USDT", "TRX")!;
  // ₦1,600,000.00 at ₦1,600.00 per USDT is exactly 1,000 USDT; the tail adds 0.000123.
  const q = quoteAmount(usdt, 160_000_000n, 160_000n * 1_000_000n, 123);
  assert.equal(fromBase(q, 6), "1000.000123");
  // A price that does not divide evenly rounds the shown cents up.
  const q2 = quoteAmount(usdt, 100_000n, 159_812n * 1_000_000n, 1);
  assert.equal(fromBase(q2, 6), "0.630001");
  // BSC's 18 decimals keep the same visible amount.
  assert.equal(fromBase(quoteAmount(optionFor("USDT", "BSC")!, 160_000_000n, 160_000n * 1_000_000n, 123), 18), "1000.000123");
  // Bitcoin: 8 places, tail in satoshi.
  const btc = optionFor("BTC", "BTC")!;
  assert.equal(fromBase(quoteAmount(btc, 10_000_000_000n, 15_000_000_000n * 1_000_000n, 7), 8), "0.66666674");
  assert.throws(() => quoteAmount(usdt, 100n, 0n, 1), /price is not available/);
});

test("received amounts are judged against the request", () => {
  const usdt = optionByKey("USDT-TRX")!;
  assert.equal(judgeAmount(usdt, 1_000_000_123n, 1_000_000_123n), "PAID");
  assert.equal(judgeAmount(usdt, 1_000_000_123n, 1_000_005_000n), "PAID"); // within a cent over
  assert.equal(judgeAmount(usdt, 1_000_000_123n, 1_100_000_000n), "OVERPAID");
  assert.equal(judgeAmount(usdt, 1_000_000_123n, 999_999_999n), "UNDERPAID");
  assert.equal(fiatShare(160_000_000n, 1_000_000_000n, 500_000_000n), 80_000_000n);
});

test("Tron: only confirmed transfers of the official USDT contract to the wallet count", async () => {
  const o = optionFor("USDT", "TRX")!;
  let url = ""; let headers: HeadersInit | undefined;
  const f = (async (u: string, init?: RequestInit) => { url = u; headers = init?.headers; return json({ success: true, data: [
    { transaction_id: "AA11", value: "1000000123", to: "TWALLETxxxxxxxxxxxxxxxxxxxxxxxxxxx", from: "Tx", block_timestamp: 1_800_000_000_000, type: "Transfer", token_info: { address: o.contract } },
    { transaction_id: "BB22", value: "5000", to: "TWALLETxxxxxxxxxxxxxxxxxxxxxxxxxxx", block_timestamp: 1_800_000_000_000, type: "Transfer", token_info: { address: "TFAKEcontract" } },
    { transaction_id: "CC33", value: "7000", to: "TOTHERxxxxxxxxxxxxxxxxxxxxxxxxxxxx", block_timestamp: 1_800_000_000_000, type: "Transfer", token_info: { address: o.contract } },
  ] }); }) as typeof fetch;
  const seen = await tronScan(env, o, "TWALLETxxxxxxxxxxxxxxxxxxxxxxxxxxx", new Date(1_799_000_000_000), f);
  assert.deepEqual(seen.map((s) => [s.txHash, s.valueBase, s.final]), [["aa11", 1_000_000_123n, true]]);
  assert.match(url, /only_confirmed=true/);
  assert.match(url, /contract_address=TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t/);
  assert.equal((headers as Record<string, string>)["TRON-PRO-API-KEY"], "k");
});

test("EVM: a transaction's token transfer to the wallet, with confirmations; failed or other-token transactions do not count", async () => {
  const o = optionFor("USDC", "BASE")!;
  const to = "0x1111111111111111111111111111111111111111";
  const topic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const pad = `0x${"0".repeat(24)}${to.slice(2)}`;
  const hash = `0x${"a".repeat(64)}`;
  const calls: string[] = [];
  const f = (async (_u: string, init?: RequestInit) => {
    const b = JSON.parse(String(init!.body)); calls.push(b.method);
    if (b.method === "eth_blockNumber") return json({ jsonrpc: "2.0", id: 1, result: "0x70" });
    if (b.method === "eth_getTransactionReceipt") return json({ jsonrpc: "2.0", id: 1, result: { status: "0x1", blockNumber: "0x64", logs: [
      { address: o.contract, topics: [topic, pad, pad], data: "0x3b9aca7b" },
      { address: "0xdeadbeef00000000000000000000000000000000", topics: [topic, pad, pad], data: "0x99" },
    ] } });
    if (b.method === "eth_getLogs") return json({ jsonrpc: "2.0", id: 1, result: [{ transactionHash: hash.toUpperCase().replace("0X", "0x"), blockNumber: "0x6f", data: "0x3b9aca7b" }] });
    return json({ jsonrpc: "2.0", id: 1, error: { message: "unknown" } });
  }) as typeof fetch;
  const s = await evmTransfer(env, o, to, hash, f);
  assert.equal(s!.valueBase, 1_000_000_123n);
  assert.equal(s!.confirmations, 13);
  assert.equal(s!.final, false); // Base needs 20
  const scan = await evmScan(env, o, to, 0x60n, f);
  assert.equal(scan[0].txHash, hash);
  assert.equal(scan[0].confirmations, 2);
  assert.equal(await evmTransfer(env, o, to, "0xnothex", f), null);
  const failed = (async (_u: string, init?: RequestInit) => { const b = JSON.parse(String(init!.body)); return json({ result: b.method === "eth_blockNumber" ? "0x70" : { status: "0x0", blockNumber: "0x64", logs: [] } }); }) as typeof fetch;
  assert.equal(await evmTransfer(env, o, to, hash, failed), null);
});

test("Bitcoin: what an address received in each transaction, with confirmations", async () => {
  const o = optionFor("BTC", "BTC")!;
  const f = (async (u: string) => {
    if (u.endsWith("/blocks/tip/height")) return new Response("900010");
    return json([
      { txid: "ABC", status: { confirmed: true, block_height: 900008, block_time: 1_800_000_000 }, vout: [{ scriptpubkey_address: "bc1qwallet", value: 66_666_674 }, { scriptpubkey_address: "bc1qchange", value: 5 }] },
      { txid: "DEF", status: { confirmed: false }, vout: [{ scriptpubkey_address: "bc1qwallet", value: 1000 }] },
    ]);
  }) as typeof fetch;
  const seen = await btcScan(env, o, "bc1qwallet", f);
  assert.deepEqual(seen.map((s) => [s.txHash, s.valueBase, s.confirmations, s.final]), [["abc", 66_666_674n, 3, true], ["def", 1000n, 0, false]]);
});

test("prices: CoinGecko's price becomes exact micro-minor units, cached for a minute", async () => {
  clearPriceCache();
  let n = 0; let key = "";
  const f = (async (_u: string, init?: RequestInit) => { n++; key = (init?.headers as Record<string, string>)["x-cg-demo-api-key"] ?? ""; return json({ tether: { ngn: 1598.12 } }); }) as typeof fetch;
  assert.equal(await coinPriceMicro("USDT", "NGN", "CG-demo", f, 1000), 159_812_000_000n);
  assert.equal(await coinPriceMicro("USDT", "NGN", "CG-demo", f, 30_000), 159_812_000_000n);
  assert.equal(n, 1);
  assert.equal(key, "CG-demo");
  clearPriceCache();
  await assert.rejects(coinPriceMicro("USDT", "NGN", "", (async () => json({})) as typeof fetch, 1), /not available/);
});

test("Busha: signatures are base64 HMAC-SHA256 of the raw body; anything else is refused", () => {
  const body = JSON.stringify({ event: "transfer.funds_received", data: { id: "TRF_1" } });
  const sig = createHmac("sha256", "whsec").update(body).digest("base64");
  assert.equal(bushaSignatureOk(body, sig, "whsec"), true);
  assert.equal(bushaSignatureOk(`${body} `, sig, "whsec"), false);
  assert.equal(bushaSignatureOk(body, sig, "other"), false);
  assert.equal(bushaSignatureOk(body, null, "whsec"), false);
  assert.equal(bushaSignatureOk(body, sig, ""), false);
});

test("Busha: a conversion is a quote on the seller's profile then a transfer from it", async () => {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> | null }[] = [];
  const f = (async (u: string, init?: RequestInit) => {
    calls.push({ url: u, headers: init?.headers as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (u.endsWith("/v1/quotes")) return json({ status: "success", data: { id: "QUO_1" } }, 201);
    return json({ status: "success", data: { id: "TRF_1", status: "pending", source_currency: "USDT", target_currency: "NGN", source_amount: "1001.25", target_amount: "1600000.00", pay_in: { type: "address", address: "TBUSHAdeposit", network: "TRX", expires_at: "2027-01-01T10:00:00Z" } } }, 201);
  }) as typeof fetch;
  const t = await startConversion({ secret: "sk", sandbox: true }, "CUS_9", { asset: "USDT", network: "TRX", payoutCurrency: "NGN", targetAmount: "1600000.00", recipientId: "REC_1", reference: "HOUSY-CRYABC" }, f);
  assert.equal(t.pay_in?.address, "TBUSHAdeposit");
  assert.equal(calls[0].url, "https://api.sandbox.busha.so/v1/quotes");
  assert.equal(calls[0].headers["X-BU-PROFILE-ID"], "CUS_9");
  assert.equal(calls[0].headers.authorization, "Bearer sk");
  assert.deepEqual(calls[0].body, { source_currency: "USDT", target_currency: "NGN", target_amount: "1600000.00", reference: "HOUSY-CRYABC", pay_in: { type: "address", network: "TRX" }, pay_out: { type: "bank_transfer", recipient_id: "REC_1" } });
  assert.deepEqual(calls[1].body, { quote_id: "QUO_1" });
});

test("Busha: refusals reach people as plain instructions, never the partner's own text", async () => {
  const f = (async () => json({ status: "error", message: "validation failed: account_number invalid checksum (code 4221)" }, 422)) as typeof fetch;
  const old = console.error; console.error = () => {};
  try {
    await assert.rejects(createBankRecipient({ secret: "sk", sandbox: false }, "CUS_1", { currency: "NGN", country: "NG", bankName: "B", bankCode: "000", accountNumber: "1", accountName: "A" }, f), (e: unknown) => e instanceof BushaError && /Check them and try again/.test(e.message) && !/checksum/.test(e.message));
    await assert.rejects(createBankRecipient({ secret: "", sandbox: false }, "CUS_1", { currency: "NGN", country: "NG", bankName: "B", bankCode: "000", accountNumber: "1", accountName: "A" }, f), /not connected yet/);
  } finally { console.error = old; }
});

test("Busha: what each transfer status means", () => {
  assert.deepEqual(transferMeaning("funds_received"), { paid: true, payout: "pending", cancelled: false });
  assert.deepEqual(transferMeaning("funds_delivered"), { paid: true, payout: "delivered", cancelled: false });
  assert.deepEqual(transferMeaning("failed"), { paid: false, payout: "failed", cancelled: false });
  assert.deepEqual(transferMeaning("funds_refunded"), { paid: false, payout: "refunded", cancelled: false });
  assert.deepEqual(transferMeaning("cancelled"), { paid: false, payout: null, cancelled: true });
  assert.deepEqual(transferMeaning("pending"), { paid: false, payout: null, cancelled: false });
});
