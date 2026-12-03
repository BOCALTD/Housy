/**
 * Crypto payments for property. A company (the seller) chooses how it is paid:
 *  - WALLET: to its own wallets. The buyer pays straight to the seller; Housy watches the blockchain for the exact amount
 *    (each request carries a tiny unique tail so it can be told apart) and records it once it is final.
 *  - LOCAL_CURRENCY: in its local currency, through its own account at Busha (a licensed conversion partner). The buyer pays
 *    an address Busha makes for this payment; Busha converts it and pays the seller's bank, and tells Housy by signed webhook.
 * Either way Housy never holds the money. A request locks the amount for a while (an hour for stablecoins, 30 minutes for
 * Bitcoin), opens with a private link the company shares with the buyer, and, once paid, becomes a payment on the deal, with
 * Housy's commission (set by the administrator) invoiced to the company monthly.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { z } from "zod";
import { withPlatformAdmin, withTenant, type Tx } from "../db";
import { logActivity } from "../audit";
import { lockKey } from "../locks";
import { randomRef } from "../tokens";
import { todayInLagos } from "../dates";
import { formatMoney, parseMoney } from "../regions";
import { rateLimit } from "../ratelimit";
import { commissionOf } from "../client-payment-rules";
import {
  OPTIONS, PARTNER_CURRENCIES, addressProblem, fiatShare, fromBase, judgeAmount, lockMinutes, optionByKey, optionFor, optionLabel, quoteAmount, toBase,
  type Network, type Option,
} from "../crypto-rules";
import { btcScan, canWatch, coinPriceMicro, evmHeight, evmScan, evmTransfer, tronScan, type ChainEnv, type Seen } from "../crypto-chain";
import * as busha from "../busha";
import { runtimeEnv } from "../runtime-env";
import { notify } from "./notifications";
import { platformConfig } from "./platform-config";
import { lockDeal, mustChange } from "./deal";
import { assertCan, type Ctx } from "./context";

const SYSTEM = "system";
const system = <T>(fn: (tx: Tx) => Promise<T>) => withPlatformAdmin(SYSTEM, fn);
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export type CryptoEnv = { enabled: boolean; busha: busha.BushaEnv | null; chain: ChainEnv; geckoKey: string };
export type Deps = { now?: Date; fetch?: typeof fetch; env?: CryptoEnv };

/** The administrator's crypto settings (Admin, Connections), with public services filled in where none is set. */
export async function cryptoEnv(): Promise<CryptoEnv> {
  const e = await runtimeEnv();
  const v = (k: string) => (e[k] ?? "").trim();
  return {
    enabled: v("CRYPTO_PAYMENTS") === "true",
    busha: v("BUSHA_SECRET_KEY") ? { secret: v("BUSHA_SECRET_KEY"), sandbox: v("BUSHA_ENV") === "sandbox" } : null,
    chain: { tronApi: v("CRYPTO_TRON_API") || "https://api.trongrid.io", tronKey: v("CRYPTO_TRON_API_KEY"), btcApi: v("CRYPTO_BTC_API") || "https://mempool.space/api", rpc: { ETH: v("CRYPTO_ETH_RPC") || undefined, BSC: v("CRYPTO_BSC_RPC") || undefined, BASE: v("CRYPTO_BASE_RPC") || undefined } },
    geckoKey: v("COINGECKO_API_KEY"),
  };
}
const envOf = async (d?: Deps) => d?.env ?? cryptoEnv();
const fetchOf = (d?: Deps) => d?.fetch ?? fetch;
const nowOf = (d?: Deps) => d?.now ?? new Date();

export type Wallet = { asset: string; network: string; address: string };
const walletsOf = (j: unknown): Wallet[] => (Array.isArray(j) ? j.filter((w): w is Wallet => !!w && typeof w === "object" && typeof (w as Wallet).address === "string" && !!optionFor((w as Wallet).asset, (w as Wallet).network)) : []);

/** The coins a company can be paid in right now, given its choice and what the platform has connected. */
export function availableOptions(setup: { enabled: boolean; mode: string; wallets: unknown; partnerRecipientId: string; partnerStatus: string; payoutCurrency: string } | null, env: CryptoEnv, currency: string): Option[] {
  if (!env.enabled || !setup?.enabled) return [];
  if (setup.mode === "LOCAL_CURRENCY") {
    const ready = !!env.busha && !!setup.partnerRecipientId && setup.partnerStatus === "verified" && setup.payoutCurrency === currency;
    return ready ? OPTIONS : [];
  }
  const ws = walletsOf(setup.wallets);
  return OPTIONS.filter((o) => ws.some((w) => w.asset === o.asset && w.network === o.network) && canWatch(env.chain, o.network));
}

// ---------- The seller's setup ----------

async function companyOf(tx: Tx, companyId: string) {
  return tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { id: true, name: true, currency: true, country: true, contactEmail: true, contactPhone: true } });
}

/** The company's crypto setup, what it can take, and what the platform has connected (never any secret). */
export async function cryptoSetup(ctx: Ctx, deps?: Deps) {
  assertCan(ctx, "crm.view");
  const env = await envOf(deps);
  return withTenant(ctx.companyId, ctx.userId, async (tx) => {
    const [setup, company] = await Promise.all([tx.cryptoPayoutSetup.findUnique({ where: { companyId: ctx.companyId } }), companyOf(tx, ctx.companyId)]);
    return {
      setup, company, wallets: walletsOf(setup?.wallets),
      options: availableOptions(setup, env, company.currency),
      platform: { enabled: env.enabled, partner: !!env.busha, partnerSandbox: !!env.busha?.sandbox, watchable: OPTIONS.filter((o) => canWatch(env.chain, o.network)).map((o) => o.key) },
      partnerCurrencyOk: (PARTNER_CURRENCIES as readonly string[]).includes(company.currency) && company.currency === "NGN",
    };
  });
}

const walletRows = z.array(z.object({ key: z.string(), address: z.string().trim().max(120) })).max(OPTIONS.length);

/** Turn crypto on or off and choose wallets or local currency. */
export async function saveCryptoChoice(ctx: Ctx, enabled: boolean, mode: "WALLET" | "LOCAL_CURRENCY") {
  assertCan(ctx, "settings.manage");
  return withTenant(ctx.companyId, ctx.userId, async (tx) => {
    const row = await tx.cryptoPayoutSetup.upsert({ where: { companyId: ctx.companyId }, create: { companyId: ctx.companyId, enabled, mode, updatedById: ctx.userId }, update: { enabled, mode, updatedById: ctx.userId } });
    await logActivity(tx, { companyId: ctx.companyId, actorId: ctx.userId, entityType: "company", entityId: ctx.companyId, action: "crypto.choice_saved", detail: { enabled, mode } });
    return row;
  });
}

/** The company's own receiving wallets, one per coin and network. Each address is checked against its network's format. */
export async function saveWallets(ctx: Ctx, raw: z.input<typeof walletRows>) {
  assertCan(ctx, "settings.manage");
  const rows = walletRows.parse(raw).filter((r) => r.address);
  const out: Wallet[] = [];
  for (const r of rows) {
    const o = optionByKey(r.key);
    if (!o) throw new Error("Choose a coin and network from the list");
    const problem = addressProblem(o.network, r.address);
    if (problem) throw new Error(`${optionLabel(o)}: ${problem}`);
    if (out.some((w) => w.asset === o.asset && w.network === o.network)) throw new Error(`${optionLabel(o)} is listed twice. Keep one address for it.`);
    out.push({ asset: o.asset, network: o.network, address: r.address.trim() });
  }
  return withTenant(ctx.companyId, ctx.userId, async (tx) => {
    const row = await tx.cryptoPayoutSetup.upsert({ where: { companyId: ctx.companyId }, create: { companyId: ctx.companyId, wallets: out, updatedById: ctx.userId }, update: { wallets: out, updatedById: ctx.userId } });
    await logActivity(tx, { companyId: ctx.companyId, actorId: ctx.userId, entityType: "company", entityId: ctx.companyId, action: "crypto.wallets_saved", detail: { wallets: out.map((w) => `${w.asset}-${w.network} …${w.address.slice(-6)}`) } });
    return row;
  });
}

const partnerSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter the company's email"),
  phone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, "Enter the phone number with its country code, such as +2348012345678"),
  incorporatedOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date the company was registered"),
  addressLine: z.string().trim().min(3, "Enter the company's address").max(200),
  city: z.string().trim().min(2, "Enter the city").max(80),
  state: z.string().trim().min(2, "Enter the state").max(80),
  postalCode: z.string().trim().max(20).default(""),
});

/**
 * Start (or continue) the company's own account at the conversion partner and return the partner's identity-check page.
 * The company completes the check there; Housy is told when it is approved.
 */
export async function startPartnerAccount(ctx: Ctx, raw: z.input<typeof partnerSchema>, deps?: Deps): Promise<string> {
  assertCan(ctx, "settings.manage");
  const env = await envOf(deps);
  if (!env.busha) throw new Error("Payouts in local currency are not connected yet. The platform administrator connects them in Admin, Connections.");
  const f = fetchOf(deps);
  const { setup, company } = await withTenant(ctx.companyId, ctx.userId, async (tx) => ({ setup: await tx.cryptoPayoutSetup.findUnique({ where: { companyId: ctx.companyId } }), company: await companyOf(tx, ctx.companyId) }));
  if (company.currency !== "NGN") throw new Error("Payouts in local currency are available for companies paid in naira for now. Choose your own wallets instead.");
  let customerId = setup?.partnerCustomerId ?? "";
  if (!customerId) {
    const d = partnerSchema.parse(raw);
    const c = await busha.createBusinessCustomer(env.busha, { ...d, country: company.country || "NG", businessName: company.name }, f);
    customerId = c.id;
    await withTenant(ctx.companyId, ctx.userId, async (tx) => {
      await tx.cryptoPayoutSetup.upsert({ where: { companyId: ctx.companyId }, create: { companyId: ctx.companyId, mode: "LOCAL_CURRENCY", partnerCustomerId: c.id, partnerStatus: c.kyc_status === "verified" ? "verified" : "pending", updatedById: ctx.userId }, update: { mode: "LOCAL_CURRENCY", partnerCustomerId: c.id, partnerStatus: c.kyc_status === "verified" ? "verified" : "pending", updatedById: ctx.userId } });
      await logActivity(tx, { companyId: ctx.companyId, actorId: ctx.userId, entityType: "company", entityId: ctx.companyId, action: "crypto.partner_account_created", detail: { partner: "Busha" } });
    });
  }
  const link = await busha.kycLink(env.busha, customerId, f);
  if (!/^https:\/\//.test(link.url)) throw new Error("The conversion partner did not return a page to open. Try again shortly.");
  return link.url;
}

/** Ask the partner where the company's identity check stands (also updated by webhook). */
export async function refreshPartnerStatus(ctx: Ctx, deps?: Deps) {
  assertCan(ctx, "settings.manage");
  const env = await envOf(deps);
  if (!env.busha) return null;
  const setup = await withTenant(ctx.companyId, ctx.userId, (tx) => tx.cryptoPayoutSetup.findUnique({ where: { companyId: ctx.companyId } }));
  if (!setup?.partnerCustomerId) return null;
  const c = await busha.getCustomer(env.busha, setup.partnerCustomerId, fetchOf(deps));
  const status = partnerStatusOf(c);
  await withTenant(ctx.companyId, ctx.userId, (tx) => tx.cryptoPayoutSetup.update({ where: { companyId: ctx.companyId }, data: { partnerStatus: status } }));
  return status;
}
const partnerStatusOf = (c: { status?: string; kyc_status?: string }) => (c.kyc_status === "verified" || c.status === "active" ? "verified" : c.status === "rejected" ? "rejected" : c.status === "in_review" || c.status === "awaiting_review" || c.status === "submitted" ? "in_review" : "pending");

export async function partnerBanks(ctx: Ctx, deps?: Deps) {
  assertCan(ctx, "settings.manage");
  const env = await envOf(deps);
  if (!env.busha) return [];
  return (await busha.listBanks(env.busha, "NGN", "NG", fetchOf(deps))).slice(0, 400);
}

/** The company's naira bank account at the partner: the account name is looked up before it is saved. */
export async function savePartnerBank(ctx: Ctx, raw: { bankCode: string; accountNumber: string }, deps?: Deps) {
  assertCan(ctx, "settings.manage");
  const env = await envOf(deps);
  if (!env.busha) throw new Error("Payouts in local currency are not connected yet.");
  const bankCode = raw.bankCode.trim(), accountNumber = raw.accountNumber.replace(/\s/g, "");
  if (!/^\d{10}$/.test(accountNumber)) throw new Error("Enter the 10-digit account number");
  if (!/^[0-9A-Za-z]{2,12}$/.test(bankCode)) throw new Error("Choose the bank");
  const setup = await withTenant(ctx.companyId, ctx.userId, (tx) => tx.cryptoPayoutSetup.findUnique({ where: { companyId: ctx.companyId } }));
  if (!setup?.partnerCustomerId) throw new Error("Start the account with the conversion partner first.");
  const f = fetchOf(deps);
  const banks = await busha.listBanks(env.busha, "NGN", "NG", f);
  const bank = banks.find((b) => b.code === bankCode);
  if (!bank) throw new Error("Choose the bank from the list");
  const resolved = await busha.resolveBank(env.busha, setup.partnerCustomerId, { currency: "NGN", country: "NG", bankCode, accountNumber }, f);
  const recipient = await busha.createBankRecipient(env.busha, setup.partnerCustomerId, { currency: "NGN", country: "NG", bankName: bank.name, bankCode, accountNumber, accountName: resolved.account_name }, f);
  const label = `${bank.name} ••${accountNumber.slice(-4)} (${resolved.account_name})`.slice(0, 200);
  await withTenant(ctx.companyId, ctx.userId, async (tx) => {
    await tx.cryptoPayoutSetup.update({ where: { companyId: ctx.companyId }, data: { partnerRecipientId: recipient.id, payoutCurrency: "NGN", bankLabel: label, updatedById: ctx.userId } });
    await logActivity(tx, { companyId: ctx.companyId, actorId: ctx.userId, entityType: "company", entityId: ctx.companyId, action: "crypto.partner_bank_saved", detail: { bank: bank.name, last4: accountNumber.slice(-4) } });
  });
  return label;
}

// ---------- Requests ----------

const requestSchema = z.object({
  kind: z.enum(["BOOKING_DEPOSIT", "PART_PAYMENT", "BALANCE", "AGENCY_FEE", "LEGAL_FEE", "OTHER"]),
  amount: z.string().trim().min(1, "Enter the amount"),
  option: z.string().trim().min(1, "Choose the coin and network"),
  buyerName: z.string().trim().max(200).default(""),
  buyerEmail: z.union([z.literal(""), z.string().trim().toLowerCase().email("Enter the buyer's email, or leave it empty")]).default(""),
  note: z.string().trim().max(500).default(""),
});

/**
 * A crypto payment request on a deal. The amount is in the company's currency; the crypto amount is locked now. Returns the
 * private link to share with the buyer (shown once; only its hash is kept).
 */
export async function requestCryptoPayment(ctx: Ctx, dealId: string, raw: z.input<typeof requestSchema>, deps?: Deps): Promise<{ ref: string; link: string }> {
  assertCan(ctx, "crm.manage");
  const d = requestSchema.parse(raw);
  const env = await envOf(deps);
  if (!env.enabled) throw new Error("Crypto payments are not switched on for this platform yet.");
  const f = fetchOf(deps), now = nowOf(deps);
  const { setup, company, deal } = await withTenant(ctx.companyId, ctx.userId, async (tx) => {
    const deal = await lockDeal(tx, ctx, dealId);
    mustChange(ctx, deal);
    if (deal.status === "CANCELLED") throw new Error("This deal was cancelled, so payments can no longer be requested on it");
    return { deal, setup: await tx.cryptoPayoutSetup.findUnique({ where: { companyId: ctx.companyId } }), company: await companyOf(tx, ctx.companyId) };
  });
  const o = optionByKey(d.option);
  if (!o || !availableOptions(setup, env, company.currency).some((x) => x.key === o.key)) throw new Error("That coin and network cannot be used yet. Set it up under Crypto payments.");
  const fiatMinor = parseMoney(d.amount, company.currency);
  if (fiatMinor <= 0n) throw new Error("The amount must be more than zero");
  const ref = randomRef("CRY", 10);
  const token = randomBytes(24).toString("base64url");
  const bps = (await platformConfig()).commissionBps.CRYPTO;
  let address = "", memo = "", amountBase: bigint, rate = "", partnerRef = "", startBlock: bigint | null = null;
  let expiresAt = new Date(now.getTime() + lockMinutes(o) * 60_000);
  if (setup!.mode === "WALLET") {
    const w = walletsOf(setup!.wallets).find((x) => x.asset === o.asset && x.network === o.network)!;
    address = w.address;
    const price = await coinPriceMicro(o.asset, company.currency, env.geckoKey, f, now.getTime()).catch((e) => { console.error("crypto price", e instanceof Error ? e.message : e); throw new Error("The coin's price is not available right now. Try again in a minute."); });
    amountBase = quoteAmount(o, fiatMinor, price, randomInt(1, 1000));
    rate = `1 ${o.asset} = ${formatMoney(price / 1_000_000n, company.currency)}`;
    if (o.network === "ETH" || o.network === "BSC" || o.network === "BASE") startBlock = await evmHeight(env.chain, o.network, f).catch((e) => { console.error("crypto node", o.network, e instanceof Error ? e.message : e); throw new Error(`${o.networkLabel} cannot be reached right now. Try again in a minute, or choose another network.`); });
  } else {
    const t = await busha.startConversion(env.busha!, setup!.partnerCustomerId, { asset: o.asset, network: o.network, payoutCurrency: company.currency, targetAmount: `${fiatMinor / 100n}.${String(fiatMinor % 100n).padStart(2, "0")}`, recipientId: setup!.partnerRecipientId, reference: `HOUSY-${ref}` }, f);
    if (!t.pay_in?.address) throw new Error("The conversion partner did not give an address to pay. Try again shortly.");
    address = t.pay_in.address; memo = t.pay_in.memo ?? ""; partnerRef = t.id;
    amountBase = toBase(t.source_amount, o.decimals);
    rate = t.rate?.rate ? `1 ${o.asset} = ${formatMoney(BigInt(Math.round(Number(t.rate.rate) * 100)), company.currency)}` : "";
    if (t.pay_in.expires_at) expiresAt = new Date(t.pay_in.expires_at);
  }
  await withTenant(ctx.companyId, ctx.userId, async (tx) => {
    const row = await tx.cryptoPayment.create({ data: {
      ref, companyId: ctx.companyId, dealId, kind: d.kind, tokenHash: hashToken(token), mode: setup!.mode, asset: o.asset, network: o.network, address, memo,
      amountBase: amountBase.toString(), amountText: fromBase(amountBase, o.decimals), fiatMinor, fiatCurrency: company.currency, rate, expiresAt,
      startBlock, partnerRef, partnerStatus: partnerRef ? "pending" : "", commissionBps: bps, buyerName: d.buyerName, buyerEmail: d.buyerEmail, note: d.note, createdById: ctx.userId,
    } });
    await tx.dealEvent.create({ data: { companyId: ctx.companyId, dealId, kind: "NOTE", summary: `Crypto payment requested: ${formatMoney(fiatMinor, company.currency)} in ${optionLabel(o)} (${ref})`, actorId: ctx.userId } });
    await logActivity(tx, { companyId: ctx.companyId, actorId: ctx.userId, entityType: "deal", entityId: dealId, action: "crypto.requested", detail: { ref: row.ref, option: o.key, fiat: fiatMinor.toString(), mode: setup!.mode } });
  });
  void deal;
  return { ref, link: `/pay/crypto/${token}` };
}

/** The crypto requests on a deal, newest first. */
export async function dealCryptoPayments(ctx: Ctx, dealId: string) {
  assertCan(ctx, "crm.view");
  return withTenant(ctx.companyId, ctx.userId, (tx) => tx.cryptoPayment.findMany({ where: { companyId: ctx.companyId, dealId }, orderBy: { createdAt: "desc" }, take: 50 }));
}

/** Cancel a request that has not been paid. A payment that arrives afterwards still shows, for the company to deal with. */
export async function cancelCryptoPayment(ctx: Ctx, ref: string) {
  assertCan(ctx, "crm.manage");
  return withTenant(ctx.companyId, ctx.userId, async (tx) => {
    const p = await tx.cryptoPayment.findFirst({ where: { companyId: ctx.companyId, ref } });
    if (!p) throw new Error("Payment request not found");
    if (p.status !== "AWAITING") throw new Error("Only a request that has not been paid can be cancelled");
    await tx.cryptoPayment.update({ where: { id: p.id }, data: { status: "CANCELLED" } });
    await logActivity(tx, { companyId: ctx.companyId, actorId: ctx.userId, entityType: "deal", entityId: p.dealId, action: "crypto.cancelled", detail: { ref } });
  });
}

// ---------- The buyer's page ----------

/** What the buyer sees, from the private link. Checks for the payment when it has not been checked in the last 20 seconds. */
export async function cryptoPaymentForBuyer(token: string, deps?: Deps) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  let p = await system((tx) => tx.cryptoPayment.findUnique({ where: { tokenHash: hashToken(token) } }));
  if (!p) return null;
  if ((p.status === "AWAITING" || p.status === "CONFIRMING") && nowOf(deps).getTime() - p.updatedAt.getTime() > 20_000) {
    await checkOne(p.id, deps).catch(() => null);
    p = (await system((tx) => tx.cryptoPayment.findUnique({ where: { id: p!.id } })))!;
  }
  const company = await system((tx) => tx.company.findUnique({ where: { id: p!.companyId }, select: { name: true } }));
  const o = optionFor(p.asset, p.network)!;
  return {
    ref: p.ref, status: p.status, company: company?.name ?? "", option: o, label: optionLabel(o), address: p.address, memo: p.memo, amount: p.amountText,
    fiat: formatMoney(p.fiatMinor, p.fiatCurrency), rate: p.rate, expiresAt: p.expiresAt, confirmations: p.confirmations, needed: o.confirmations,
    txHash: p.txHash, mode: p.mode, buyerName: p.buyerName, paidAt: p.paidAt, canGiveHash: p.mode === "WALLET" && (o.network === "ETH" || o.network === "BSC" || o.network === "BASE"),
  };
}

/** The buyer gives the transaction ID after paying (EVM networks), so it is found at once rather than by scanning. */
export async function giveTransactionId(token: string, hash: string, deps?: Deps) {
  if (!(await rateLimit(`crypto-hash:${token.slice(0, 16)}`, 10, 15 * 60_000))) throw new Error("Too many tries. Wait a few minutes and try again.");
  const h = hash.trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(h)) throw new Error("Paste the transaction ID: it starts with 0x and has 64 letters and numbers after it.");
  const p = await system((tx) => tx.cryptoPayment.findUnique({ where: { tokenHash: hashToken(token) } }));
  if (!p || p.mode !== "WALLET") throw new Error("Payment request not found");
  if (p.status !== "AWAITING" && p.status !== "CONFIRMING") return p.status;
  const other = await system((tx) => tx.cryptoPayment.findFirst({ where: { network: p.network, txHash: h, NOT: { id: p.id } } }));
  if (other) throw new Error("That transaction has already been used for another payment.");
  await system((tx) => tx.cryptoPayment.update({ where: { id: p.id }, data: { txHash: h } }));
  try { await checkOne(p.id, deps); }
  catch (e) { console.error("crypto check", p.ref, e instanceof Error ? e.message : e); throw new Error("We could not reach the network just now. Your transaction ID is saved and this page keeps checking."); }
  return (await system((tx) => tx.cryptoPayment.findUniqueOrThrow({ where: { id: p.id } }))).status;
}

// ---------- Checking ----------

/** Late payments of a stablecoin at the locked amount are still accepted for a day after the lock; Bitcoin's are not. */
const GRACE_MS = 24 * 3600_000;

async function seenFor(env: CryptoEnv, o: Option, p: { address: string; txHash: string | null; startBlock: bigint | null; createdAt: Date }, f: typeof fetch): Promise<Seen[]> {
  if (o.network === "TRX") return tronScan(env.chain, o, p.address, p.createdAt, f);
  if (o.network === "BTC") return btcScan(env.chain, o, p.address, f);
  if (p.txHash) { const s = await evmTransfer(env.chain, o, p.address, p.txHash, f); return s ? [s] : []; }
  return evmScan(env.chain, o, p.address, p.startBlock ?? 0n, f);
}

/** Check one request against the blockchain (wallet payments) or the partner (local currency), and settle it when it is final. */
export async function checkOne(id: string, deps?: Deps): Promise<string> {
  const env = await envOf(deps), f = fetchOf(deps), now = nowOf(deps);
  const p = await system((tx) => tx.cryptoPayment.findUnique({ where: { id } }));
  if (!p || !(p.status === "AWAITING" || p.status === "CONFIRMING")) return p?.status ?? "MISSING";
  const o = optionFor(p.asset, p.network)!;
  if (p.mode === "LOCAL_CURRENCY") {
    const setup = await system((tx) => tx.cryptoPayoutSetup.findUnique({ where: { companyId: p.companyId } }));
    if (!env.busha || !setup?.partnerCustomerId || !p.partnerRef) return p.status;
    const t = await busha.getTransfer(env.busha, setup.partnerCustomerId, p.partnerRef, f);
    await applyTransfer(t, now);
    return (await system((tx) => tx.cryptoPayment.findUniqueOrThrow({ where: { id } }))).status;
  }
  const expected = BigInt(p.amountBase);
  const late = now.getTime() > p.expiresAt.getTime();
  if (late && (!o.stable || now.getTime() > p.expiresAt.getTime() + GRACE_MS)) {
    if (p.status === "AWAITING" && !p.txHash) { await system((tx) => tx.cryptoPayment.update({ where: { id }, data: { status: "EXPIRED" } })); return "EXPIRED"; }
  }
  const seen = await seenFor(env, o, p, f);
  // The given transaction, or the one transfer of exactly this amount (the unique tail tells requests apart). A transaction
  // already used by another request never counts twice.
  const used = new Set((await system((tx) => tx.cryptoPayment.findMany({ where: { network: p.network, txHash: { in: seen.map((s) => s.txHash) }, NOT: { id } }, select: { txHash: true } }))).map((r) => r.txHash));
  const pool = seen.filter((s) => !used.has(s.txHash) && (!s.at || s.at.getTime() >= p.createdAt.getTime() - 60_000));
  const hit = p.txHash ? pool.find((s) => s.txHash === p.txHash) : pool.find((s) => s.valueBase === expected);
  if (!hit) { await system((tx) => tx.cryptoPayment.update({ where: { id }, data: { updatedAt: now } })); return p.status; }
  if (!hit.final) {
    await system((tx) => tx.cryptoPayment.update({ where: { id }, data: { status: "CONFIRMING", txHash: hit.txHash, confirmations: hit.confirmations, receivedBase: hit.valueBase.toString() } }));
    return "CONFIRMING";
  }
  return settle(id, { receivedBase: hit.valueBase, txHash: hit.txHash, confirmations: hit.confirmations, now });
}

/** Record a final payment on the deal: once only, inside the company's own records, with the commission fixed on the request. */
async function settle(id: string, s: { receivedBase: bigint; txHash: string | null; confirmations: number; now: Date; payoutNote?: string }): Promise<string> {
  const p = await system((tx) => tx.cryptoPayment.findUniqueOrThrow({ where: { id } }));
  return withTenant(p.companyId, p.createdById, async (tx) => {
    await lockKey(tx, `crypto:${p.id}`);
    const cur = await tx.cryptoPayment.findUniqueOrThrow({ where: { id } });
    if (cur.dealPaymentId) return cur.status;
    const o = optionFor(cur.asset, cur.network)!;
    const expected = BigInt(cur.amountBase);
    const verdict = cur.mode === "LOCAL_CURRENCY" ? "PAID" : judgeAmount(o, expected, s.receivedBase);
    const amount = verdict === "UNDERPAID" ? fiatShare(cur.fiatMinor, expected, s.receivedBase) : cur.fiatMinor;
    const status = verdict === "UNDERPAID" ? "UNDERPAID" : "PAID";
    if (amount <= 0n) return cur.status;
    // A transaction already recorded on another request is never stored twice (the partner's reports can repeat).
    const clash = s.txHash ? await tx.cryptoPayment.findFirst({ where: { network: cur.network, txHash: s.txHash, NOT: { id } }, select: { id: true } }) : null;
    if (clash && cur.mode === "WALLET") return cur.status;
    if (clash) s = { ...s, txHash: null };
    const reference = (s.txHash ?? cur.partnerRef ?? cur.ref).slice(0, 200);
    const note = [`${fromBase(s.receivedBase, o.decimals)} ${o.asset} on ${o.networkLabel}`, verdict === "OVERPAID" ? "more than asked was sent" : "", verdict === "UNDERPAID" ? `short of ${cur.amountText} ${o.asset} asked` : "", cur.mode === "LOCAL_CURRENCY" ? "converted by Busha and paid to the company's bank" : "paid to the company's own wallet"].filter(Boolean).join("; ");
    const dp = await tx.dealPayment.create({ data: { companyId: cur.companyId, dealId: cur.dealId, kind: cur.kind, amountKobo: amount, paidOn: todayInLagos(), method: `Crypto: ${optionLabel(o)}`, reference, note: `${cur.ref}: ${note}`.slice(0, 1000), recordedById: cur.createdById } });
    await tx.cryptoPayment.update({ where: { id }, data: {
      status, receivedBase: s.receivedBase.toString(), txHash: s.txHash ?? cur.txHash, confirmations: s.confirmations, paidAt: s.now, dealPaymentId: dp.id,
      commissionMinor: cur.commissionBps > 0 ? commissionOf(amount, cur.commissionBps) : 0n, ...(s.payoutNote ? { payoutNote: s.payoutNote } : {}),
    } });
    await logActivity(tx, { companyId: cur.companyId, actorId: SYSTEM, entityType: "deal", entityId: cur.dealId, action: "crypto.paid", detail: { ref: cur.ref, status, amount: amount.toString(), tx: s.txHash } });
    const deal = await tx.deal.findUnique({ where: { id: cur.dealId }, select: { ownerId: true, ref: true } });
    for (const uid of new Set([cur.createdById, deal?.ownerId].filter(Boolean) as string[])) {
      await notify(tx, uid, { kind: "deal.crypto_paid", title: status === "PAID" ? `Crypto payment received on ${deal?.ref ?? "a deal"}` : `Part of a crypto payment received on ${deal?.ref ?? "a deal"}`, body: `${formatMoney(amount, cur.fiatCurrency)} (${note}). It is recorded on the deal.`, link: `/app/deals/${cur.dealId}`, dedupeKey: `crypto-paid:${cur.id}`, email: true });
    }
    return status;
  });
}

/** Apply a transfer's state from the partner (its webhook or a check). */
async function applyTransfer(t: busha.BushaTransfer, now: Date) {
  const p = await system((tx) => tx.cryptoPayment.findFirst({ where: { partnerRef: t.id } }));
  if (!p) return;
  const m = busha.transferMeaning(t.status);
  const o = optionFor(p.asset, p.network)!;
  await system((tx) => tx.cryptoPayment.update({ where: { id: p.id }, data: { partnerStatus: t.status.slice(0, 40) } }));
  if (m.paid && !p.dealPaymentId) {
    let received: bigint;
    try { received = toBase(t.source_amount, o.decimals); } catch { received = BigInt(p.amountBase); }
    await settle(p.id, { receivedBase: received, txHash: t.pay_in?.blockchain_hash?.toLowerCase() || null, confirmations: o.confirmations, now, payoutNote: m.payout === "delivered" ? "Paid to the company's bank" : "Being converted and paid to the company's bank" });
    return;
  }
  if (m.cancelled && !p.dealPaymentId && (p.status === "AWAITING" || p.status === "CONFIRMING")) { await system((tx) => tx.cryptoPayment.update({ where: { id: p.id }, data: { status: "CANCELLED" } })); return; }
  if (m.payout === "failed") {
    if (!p.dealPaymentId) { await system((tx) => tx.cryptoPayment.update({ where: { id: p.id }, data: { status: "FAILED", payoutNote: (t.error?.message ?? "The payment did not go through").slice(0, 300) } })); return; }
    await withTenant(p.companyId, p.createdById, async (tx) => {
      await tx.cryptoPayment.update({ where: { id: p.id }, data: { payoutNote: "The payout to your bank did not go through. Busha holds the money; check your bank details with Busha." } });
      await notify(tx, p.createdById, { kind: "deal.crypto_payout_failed", title: "A crypto payout to your bank did not go through", body: `${p.ref}: the buyer's payment arrived and was converted, but the bank payout failed. Busha holds the money; check your bank details with Busha.`, link: `/app/deals/${p.dealId}`, dedupeKey: `crypto-payout-failed:${p.id}`, email: true });
    });
    return;
  }
  if (m.payout === "delivered" && p.dealPaymentId) { await system((tx) => tx.cryptoPayment.update({ where: { id: p.id }, data: { payoutNote: "Paid to the company's bank" } })); return; }
  if (m.payout === "refunded" && p.dealPaymentId) {
    // The partner sent the money back to the buyer: the deal payment is cancelled out with a reversal.
    await withTenant(p.companyId, p.createdById, async (tx) => {
      const dp = await tx.dealPayment.findUnique({ where: { id: p.dealPaymentId! } });
      if (dp && !(await tx.dealPayment.findFirst({ where: { reversesId: dp.id } }))) {
        await tx.dealPayment.create({ data: { companyId: dp.companyId, dealId: dp.dealId, kind: dp.kind, amountKobo: dp.amountKobo, paidOn: todayInLagos(), reference: dp.reference, note: `${p.ref}: refunded to the buyer by Busha`, reversesId: dp.id, recordedById: SYSTEM } });
      }
      await tx.cryptoPayment.update({ where: { id: p.id }, data: { status: "REFUNDED", payoutNote: "Refunded to the buyer by Busha", commissionMinor: 0n } });
      await logActivity(tx, { companyId: p.companyId, actorId: SYSTEM, entityType: "deal", entityId: p.dealId, action: "crypto.refunded", detail: { ref: p.ref } });
    });
  }
}

/** The partner's signed webhook. Returns false when the signature does not match (the caller answers 401). */
export async function bushaWebhook(rawBody: string, signature: string | null, deps?: Deps): Promise<boolean> {
  const e = await runtimeEnv();
  if (!busha.bushaSignatureOk(rawBody, signature, (e.BUSHA_WEBHOOK_SECRET ?? "").trim())) return false;
  let body: { event?: string; data?: Record<string, unknown> };
  try { body = JSON.parse(rawBody); } catch { return true; }
  const ev = String(body.event ?? "");
  const data = body.data ?? {};
  if (ev.startsWith("transfer.") && typeof data.id === "string") await applyTransfer(data as unknown as busha.BushaTransfer, nowOf(deps));
  if (ev.startsWith("customer.") && typeof data.id === "string") {
    const status = ev === "customer.verification.active" ? "verified" : ev === "customer.verification.rejected" ? "rejected" : ev === "customer.verification.in_review" ? "in_review" : ev === "customer.verification.inactive" ? "pending" : null;
    if (status) await system((tx) => tx.cryptoPayoutSetup.updateMany({ where: { partnerCustomerId: data.id as string }, data: { partnerStatus: status } }));
  }
  return true;
}

/** The scheduled check: requests waiting or confirming (oldest checks first), and expiry of old ones. */
export async function watchCryptoPayments(deps?: Deps): Promise<{ checked: number; paid: number }> {
  const now = nowOf(deps);
  const rows = await system((tx) => tx.cryptoPayment.findMany({ where: { status: { in: ["AWAITING", "CONFIRMING"] }, updatedAt: { lt: new Date(now.getTime() - 60_000) } }, orderBy: { updatedAt: "asc" }, take: 100, select: { id: true } }));
  let paid = 0;
  for (const r of rows) {
    const s = await checkOne(r.id, deps).catch(() => "ERROR");
    if (s === "PAID" || s === "UNDERPAID") paid++;
  }
  return { checked: rows.length, paid };
}

/** Housy's commission on last month's crypto payments, invoiced to each company (with the same terms as other commission). */
export async function invoiceCryptoCommissions(now = new Date()) {
  const { previousMonth } = await import("../client-payment-rules");
  const { from, to, label } = previousMonth(now);
  const due = await system((tx) => tx.cryptoPayment.groupBy({ by: ["companyId", "fiatCurrency"], where: { status: { in: ["PAID", "UNDERPAID"] }, commissionMinor: { gt: 0n }, commissionInvoiceId: null, paidAt: { gte: from, lt: to } } }));
  let made = 0;
  for (const g of due) {
    await system(async (tx) => {
      await lockKey(tx, `crypto-commission:${g.companyId}`);
      const rows = await tx.cryptoPayment.findMany({ where: { companyId: g.companyId, fiatCurrency: g.fiatCurrency, status: { in: ["PAID", "UNDERPAID"] }, commissionMinor: { gt: 0n }, commissionInvoiceId: null, paidAt: { gte: from, lt: to } }, select: { id: true, commissionMinor: true } });
      const total = rows.reduce((n, r) => n + r.commissionMinor, 0n);
      if (total <= 0n) return;
      const company = await tx.company.findUniqueOrThrow({ where: { id: g.companyId }, select: { name: true } });
      const inv = await tx.invoice.create({ data: { ref: randomRef("INV"), purpose: "COMMISSION", ownerKind: "COMPANY", ownerCompanyId: g.companyId, ownerName: company.name, subjectId: g.companyId, description: `Housy commission for ${label} on crypto property payments (${rows.length})`, amountKobo: total, currency: g.fiatCurrency, dueOn: new Date(now.getTime() + 14 * 86_400_000), createdById: SYSTEM } });
      await tx.cryptoPayment.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { commissionInvoiceId: inv.id } });
      await logActivity(tx, { companyId: g.companyId, actorId: SYSTEM, entityType: "invoice", entityId: inv.id, action: "invoice.created", detail: { ref: inv.ref, purpose: "COMMISSION", month: label, crypto: true } });
      const admins = await tx.membership.findMany({ where: { companyId: g.companyId, status: "ACTIVE", role: "COMPANY_SUPER_ADMIN" }, select: { userId: true } });
      for (const a of admins) await notify(tx, a.userId, { kind: "billing.invoice", title: `Housy commission for ${label}: ${formatMoney(total, g.fiatCurrency)}`, body: "On crypto payments for property. Pay it from Billing.", link: `/app/billing/${inv.id}`, email: true });
      made++;
    });
  }
  return made;
}

export type { Network };

/** The company's crypto payment requests across deals, newest first (for its Crypto payments page). */
export async function companyCryptoPayments(ctx: Ctx) {
  assertCan(ctx, "crm.view");
  return withTenant(ctx.companyId, ctx.userId, (tx) => tx.cryptoPayment.findMany({ where: { companyId: ctx.companyId }, orderBy: { createdAt: "desc" }, take: 200 }).then(async (rows) => {
    const deals = await tx.deal.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.dealId))] } }, select: { id: true, ref: true, title: true } });
    return rows.map((r) => ({ ...r, deal: deals.find((d) => d.id === r.dealId) ?? null }));
  }));
}
