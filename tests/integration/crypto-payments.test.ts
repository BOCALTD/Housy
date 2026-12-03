/**
 * Crypto payments for property. A seller chooses how it is paid: straight to its own wallets (worldwide; Housy reads the
 * blockchain and records the payment on the deal) or converted to local currency and paid to its bank by Busha (naira first).
 * Blockchains, prices and Busha are fakes that answer like the real services. Housy never holds the money.
 */
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { prisma, withPlatformAdmin, withTenant } from "../../src/lib/db";
import { createAsset } from "../../src/lib/services/assets";
import { createClient } from "../../src/lib/services/crm";
import { createDeal } from "../../src/lib/services/deal";
import { changeBusinessCountry } from "../../src/lib/services/business-region";
import { forgetPlatformConfig, saveCommission } from "../../src/lib/services/platform-config";
import { clearPriceCache } from "../../src/lib/crypto-chain";
import {
  bushaWebhook, cancelCryptoPayment, checkOne, companyCryptoPayments, cryptoPaymentForBuyer, cryptoSetup, dealCryptoPayments, giveTransactionId,
  invoiceCryptoCommissions, requestCryptoPayment, saveCryptoChoice, savePartnerBank, saveWallets, startPartnerAccount, watchCryptoPayments, type CryptoEnv,
} from "../../src/lib/services/crypto-payments";
import { addMember, newCompany, newPlatformAdmin, relativeDate } from "./helpers";
import type { Ctx } from "../../src/lib/services/context";

const WH = "busha-webhook-secret-for-tests";
const TRON_USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const TRON_WALLET = "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE";
const BASE_WALLET = "0x1111111111111111111111111111111111111111";
const BTC_WALLET = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";

// ---------- The fake world ----------
const world = {
  tron: [] as { transaction_id: string; value: string; to: string; block_timestamp: number; type: string; token_info: { address: string } }[],
  height: 1000n,
  receipts: new Map<string, { status: string; blockNumber: string; logs: { address: string; topics: string[]; data: string }[] }>(),
  busha: { transfers: new Map<string, Record<string, unknown>>(), calls: [] as string[] },
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const fake = (async (url: string | URL, init?: RequestInit) => {
  const u = new URL(String(url));
  if (u.host === "api.coingecko.com") return json({ tether: { ngn: 1600, usd: 1 }, "usd-coin": { ngn: 1600, usd: 1 }, bitcoin: { usd: 100000, ngn: 160_000_000 } });
  if (u.host === "tron.test") return json({ success: true, data: world.tron.filter((t) => u.pathname.includes(t.to)) });
  if (u.host === "btc.test") return u.pathname.endsWith("/blocks/tip/height") ? new Response("900000") : json([]);
  if (u.host === "base.test") {
    const b = JSON.parse(String(init!.body));
    if (b.method === "eth_blockNumber") return json({ result: `0x${world.height.toString(16)}` });
    if (b.method === "eth_getTransactionReceipt") return json({ result: world.receipts.get(b.params[0]) ?? null });
    if (b.method === "eth_getLogs") return json({ result: [] });
  }
  if (u.host === "api.sandbox.busha.so") {
    world.busha.calls.push(`${init?.method ?? "GET"} ${u.pathname}`);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (u.pathname === "/v1/customers") return json({ status: "success", data: { id: "CUS_1", status: "pending", kyc_status: "unverified" } }, 201);
    if (u.pathname === "/v1/customers/CUS_1/kyc-link") return json({ status: "success", data: { url: "https://kyc.sandbox.busha.so/start/abc" } });
    if (u.pathname === "/v1/banks") return json({ status: "success", data: [{ name: "Test Bank", code: "058" }] });
    if (u.pathname === "/v1/recipients/resolve-bank-account") return json({ status: "success", data: { account_name: "TEST CRYPTO HOMES LTD" } });
    if (u.pathname === "/v1/recipients") return json({ status: "success", data: { id: "REC_1" } }, 201);
    if (u.pathname === "/v1/quotes") return json({ status: "success", data: { id: `QUO_${body.reference}` } }, 201);
    if (u.pathname === "/v1/transfers") {
      const id = `TRF_${world.busha.transfers.size + 1}`;
      const t = { id, status: "pending", source_currency: "USDT", target_currency: "NGN", source_amount: "1001.25", target_amount: "1600000.00", rate: { rate: "1598" }, pay_in: { type: "address", address: "TBushaDepositAddress11111111111111", network: "TRX", expires_at: new Date(Date.now() + 3600_000).toISOString() } };
      world.busha.transfers.set(id, t);
      return json({ status: "success", data: t }, 201);
    }
    const m = u.pathname.match(/^\/v1\/transfers\/(TRF_\d+)$/);
    if (m) return json({ status: "success", data: world.busha.transfers.get(m[1]) });
  }
  return json({ error: "not faked" }, 404);
}) as typeof fetch;

const chain = { tronApi: "https://tron.test", tronKey: "", btcApi: "https://btc.test/api", rpc: { BASE: "https://base.test" } };
const walletEnv: CryptoEnv = { enabled: true, busha: null, chain, geckoKey: "" };
const localEnv: CryptoEnv = { enabled: true, busha: { secret: "sk_test", sandbox: true }, chain, geckoKey: "" };
const deps = (env: CryptoEnv, now = new Date()) => ({ env, fetch: fake, now });

before(() => { process.env.BUSHA_WEBHOOK_SECRET = WH; clearPriceCache(); });
after(async () => { delete process.env.BUSHA_WEBHOOK_SECRET; await saveCommission((await newPlatformAdmin()).id, { CRYPTO: "0" }); forgetPlatformConfig(); await prisma.$disconnect(); });

async function dealFor(admin: Ctx, label: string) {
  const agent = await addMember(admin, "AGENT", `${label}-ag`);
  const asset = await createAsset(admin, { name: `${label} villa`, assetClass: "RESIDENTIAL", category: "House", companyRelationship: "OWNER" });
  const client = await createClient(agent, { name: "Crypto Buyer", phone: "08037770002" } as never);
  const deal = await createDeal(agent, { clientId: client.id, assetId: asset.id, type: "SALE", asking: "80,000,000", expectedCloseOn: relativeDate(30) } as never);
  return { agent, deal };
}
const tokenOf = (link: string) => link.replace("/pay/crypto/", "");
const row = (ref: string) => withPlatformAdmin("system", (tx) => tx.cryptoPayment.findUniqueOrThrow({ where: { ref } }));
const sign = (raw: string) => createHmac("sha256", WH).update(raw).digest("base64");

test("a seller abroad is paid in USDT straight to its own Tron wallet: found on the blockchain and recorded on the deal once", async () => {
  const pa = await newPlatformAdmin();
  await saveCommission(pa.id, { CRYPTO: "1" });
  const admin = await newCompany("crypto-us");
  await changeBusinessCountry(admin, "US");
  const { agent, deal } = await dealFor(admin, "crypto-us");

  // Only the company administrator sets how the company is paid; addresses are checked against their network.
  await assert.rejects(saveWallets(agent, [{ key: "USDT-TRX", address: TRON_WALLET }]), /permission|not allowed|cannot/i);
  await assert.rejects(saveWallets(admin, [{ key: "USDT-TRX", address: BASE_WALLET }]), /Tron address starts with T/);
  await assert.rejects(requestCryptoPayment(admin, deal.id, { kind: "PART_PAYMENT", amount: "1,000", option: "USDT-TRX" }, deps(walletEnv)), /cannot be used yet/);
  await saveCryptoChoice(admin, true, "WALLET");
  await saveWallets(admin, [{ key: "USDT-TRX", address: TRON_WALLET }, { key: "USDC-BASE", address: BASE_WALLET }, { key: "BTC-BTC", address: BTC_WALLET }]);
  const s = await cryptoSetup(admin, deps(walletEnv));
  assert.deepEqual(s.options.map((o) => o.key).sort(), ["BTC-BTC", "USDC-BASE", "USDT-TRX"]);
  assert.equal(s.partnerCurrencyOk, false, "naira payouts are offered only to companies paid in naira");

  // A dollar request: the crypto amount is locked with a unique tail; the private link is given once.
  const req = await requestCryptoPayment(admin, deal.id, { kind: "PART_PAYMENT", amount: "1,000", option: "USDT-TRX", buyerName: "Jane Doe", buyerEmail: "jane@example.test" }, deps(walletEnv));
  let p = await row(req.ref);
  assert.equal(p.fiatCurrency, "USD");
  assert.equal(p.fiatMinor, 100_000n);
  assert.match(p.amountText, /^1000\.000[0-9]{0,2}[1-9]$/);
  assert.equal(p.address, TRON_WALLET);
  const buyer = await cryptoPaymentForBuyer(tokenOf(req.link), deps(walletEnv));
  assert.equal(buyer!.status, "AWAITING");
  assert.equal(buyer!.fiat, "$1,000");
  assert.equal(await cryptoPaymentForBuyer("not-a-real-token-at-all-xxxx"), null);

  // Another token's transfer, and a different amount, do not count; the exact amount does.
  world.tron.push({ transaction_id: "FAKE01", value: p.amountBase, to: TRON_WALLET, block_timestamp: Date.now(), type: "Transfer", token_info: { address: "TFakeTokenContract1111111111111111" } });
  world.tron.push({ transaction_id: "SMALL1", value: "5000000", to: TRON_WALLET, block_timestamp: Date.now(), type: "Transfer", token_info: { address: TRON_USDT } });
  assert.equal(await checkOne(p.id, deps(walletEnv)), "AWAITING");
  world.tron.push({ transaction_id: "AABB01", value: p.amountBase, to: TRON_WALLET, block_timestamp: Date.now(), type: "Transfer", token_info: { address: TRON_USDT } });
  assert.equal(await checkOne(p.id, deps(walletEnv)), "PAID");
  p = await row(req.ref);
  assert.equal(p.txHash, "aabb01");
  assert.equal(p.commissionMinor, 1_000n, "1% of $1,000 is $10");
  const payments = await withTenant(admin.companyId, admin.userId, (tx) => tx.dealPayment.findMany({ where: { dealId: deal.id } }));
  assert.equal(payments.length, 1);
  assert.equal(payments[0].amountKobo, 100_000n);
  assert.equal(payments[0].method, "Crypto: USDT on Tron (TRC-20)");
  // Checking again never records it twice; a paid request cannot be cancelled.
  assert.equal(await checkOne(p.id, deps(walletEnv)), "PAID");
  assert.equal((await withTenant(admin.companyId, admin.userId, (tx) => tx.dealPayment.count({ where: { dealId: deal.id } }))), 1);
  await assert.rejects(cancelCryptoPayment(admin, req.ref), /not been paid/);

  // Other companies never see it.
  const other = await newCompany("crypto-other");
  assert.equal((await companyCryptoPayments(other)).length, 0);
  assert.equal(await withTenant(other.companyId, other.userId, (tx) => tx.cryptoPayment.count({ where: { ref: req.ref } })), 0);
  assert.equal((await dealCryptoPayments(admin, deal.id)).length, 1);

  // Bitcoin quotes lock for 30 minutes and then expire; stablecoins wait a day for a late payment at the locked amount.
  const btc = await requestCryptoPayment(admin, deal.id, { kind: "BALANCE", amount: "500", option: "BTC-BTC" }, deps(walletEnv));
  assert.equal((await row(btc.ref)).amountText, "0.005" + (await row(btc.ref)).amountText.slice(5));
  assert.equal(await checkOne((await row(btc.ref)).id, deps(walletEnv, new Date(Date.now() + 31 * 60_000))), "EXPIRED");
  const late = await requestCryptoPayment(admin, deal.id, { kind: "BALANCE", amount: "200", option: "USDT-TRX" }, deps(walletEnv));
  assert.equal(await checkOne((await row(late.ref)).id, deps(walletEnv, new Date(Date.now() + 2 * 3600_000))), "AWAITING");
  assert.equal(await checkOne((await row(late.ref)).id, deps(walletEnv, new Date(Date.now() + 30 * 3600_000))), "EXPIRED");
  const cancel = await requestCryptoPayment(admin, deal.id, { kind: "BALANCE", amount: "300", option: "USDT-TRX" }, deps(walletEnv));
  await cancelCryptoPayment(admin, cancel.ref);
  assert.equal((await row(cancel.ref)).status, "CANCELLED");

  // Housy's commission is invoiced the next month, once.
  const next = new Date(); next.setUTCMonth(next.getUTCMonth() + 1, 15);
  await invoiceCryptoCommissions(next);
  await invoiceCryptoCommissions(next);
  const invoices = await withPlatformAdmin("system", (tx) => tx.invoice.findMany({ where: { ownerCompanyId: admin.companyId, purpose: "COMMISSION" } }));
  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].amountKobo, 1_000n);
  assert.equal(invoices[0].currency, "USD");
});

test("Base USDC: the buyer's transaction ID is checked, waits for confirmations, cannot be reused, and a short payment is recorded as part paid", async () => {
  clearPriceCache();
  const admin = await newCompany("crypto-base");
  const { deal } = await dealFor(admin, "crypto-base");
  await saveCryptoChoice(admin, true, "WALLET");
  await saveWallets(admin, [{ key: "USDC-BASE", address: BASE_WALLET }]);
  world.height = 2000n;
  const req = await requestCryptoPayment(admin, deal.id, { kind: "BOOKING_DEPOSIT", amount: "1,600,000", option: "USDC-BASE" }, deps(walletEnv));
  const p = await row(req.ref);
  assert.equal(p.fiatCurrency, "NGN");
  assert.match(p.amountText, /^1000\.000[0-9]{0,2}[1-9]$/, "₦1,600,000 at ₦1,600 per USDC");
  assert.equal(p.startBlock, 2000n);

  await assert.rejects(giveTransactionId(tokenOf(req.link), "not a hash"), /starts with 0x/);
  const hash = `0x${"b".repeat(64)}`;
  const pad = `0x${"0".repeat(24)}${BASE_WALLET.slice(2)}`;
  world.receipts.set(hash, { status: "0x1", blockNumber: "0x7d5", logs: [{ address: BASE_USDC, topics: [TOPIC, pad, pad], data: `0x${BigInt(p.amountBase).toString(16)}` }] });
  world.height = 2005n; // 1 confirmation of the 20 Base needs
  assert.equal(await giveTransactionId(tokenOf(req.link), hash, deps(walletEnv)), "CONFIRMING");
  world.height = 2030n;
  assert.equal(await checkOne(p.id, deps(walletEnv)), "PAID");

  // The same transaction for another request is refused.
  const req2 = await requestCryptoPayment(admin, deal.id, { kind: "BALANCE", amount: "800,000", option: "USDC-BASE" }, deps(walletEnv));
  await assert.rejects(giveTransactionId(tokenOf(req2.link), hash, deps(walletEnv)), /already been used/);

  // Half of what was asked arrives: half the naira is recorded and the request shows part paid.
  const p2 = await row(req2.ref);
  const half = `0x${"c".repeat(64)}`;
  world.receipts.set(half, { status: "0x1", blockNumber: "0x7ee", logs: [{ address: BASE_USDC, topics: [TOPIC, pad, pad], data: `0x${(BigInt(p2.amountBase) / 2n).toString(16)}` }] });
  world.height = 2100n;
  assert.equal(await giveTransactionId(tokenOf(req2.link), half, deps(walletEnv)), "UNDERPAID");
  const recorded = await withTenant(admin.companyId, admin.userId, (tx) => tx.dealPayment.findFirstOrThrow({ where: { reference: half } }));
  assert.ok(recorded.amountKobo > 39_999_000n && recorded.amountKobo <= 40_000_000n, `about ₦400,000 recorded, got ${recorded.amountKobo}`);
  assert.match(recorded.note, /short of/);

  // A failed transaction never counts.
  const req3 = await requestCryptoPayment(admin, deal.id, { kind: "OTHER", amount: "10,000", option: "USDC-BASE" }, deps(walletEnv));
  const bad = `0x${"d".repeat(64)}`;
  world.receipts.set(bad, { status: "0x0", blockNumber: "0x7ee", logs: [] });
  assert.equal(await giveTransactionId(tokenOf(req3.link), bad, deps(walletEnv)), "AWAITING");
  // The scheduled check runs without error over what is waiting.
  const w = await watchCryptoPayments(deps(walletEnv, new Date(Date.now() + 5 * 60_000)));
  assert.ok(w.checked >= 1);
});

test("a Nigerian seller takes crypto converted to naira by Busha: its own verified account, its own bank, signed updates from Busha", async () => {
  const admin = await newCompany("crypto-ngn");
  const { agent, deal } = await dealFor(admin, "crypto-ngn");
  await saveCryptoChoice(admin, true, "LOCAL_CURRENCY");
  assert.equal((await cryptoSetup(admin, deps(localEnv))).options.length, 0, "nothing can be requested before the account and bank are ready");
  await assert.rejects(startPartnerAccount(agent, { email: "a@b.co", phone: "+2348012345678", incorporatedOn: "2020-01-02", addressLine: "1 Test Road", city: "Lagos", state: "Lagos" }, deps(localEnv)), /permission|not allowed|cannot/i);
  await assert.rejects(startPartnerAccount(admin, { email: "a@b.co", phone: "08012345678", incorporatedOn: "2020-01-02", addressLine: "1 Test Road", city: "Lagos", state: "Lagos" }, deps(localEnv)), /country code/);
  const url = await startPartnerAccount(admin, { email: "a@b.co", phone: "+2348012345678", incorporatedOn: "2020-01-02", addressLine: "1 Test Road", city: "Lagos", state: "Lagos" }, deps(localEnv));
  assert.equal(url, "https://kyc.sandbox.busha.so/start/abc");

  // Busha says the identity check passed (a forged message is refused).
  const kyc = JSON.stringify({ event: "customer.verification.active", data: { id: "CUS_1" } });
  assert.equal(await bushaWebhook(kyc, "forged"), false);
  assert.equal(await bushaWebhook(kyc, sign(kyc)), true);
  assert.equal(await savePartnerBank(admin, { bankCode: "058", accountNumber: "0123456789" }, deps(localEnv)), "Test Bank ••6789 (TEST CRYPTO HOMES LTD)");
  const s = await cryptoSetup(admin, deps(localEnv));
  assert.equal(s.options.length, 6);

  // The request is a Busha transfer on the seller's own profile; the buyer pays Busha's deposit address.
  const req = await requestCryptoPayment(admin, deal.id, { kind: "PART_PAYMENT", amount: "1,600,000", option: "USDT-TRX" }, deps(localEnv));
  let p = await row(req.ref);
  assert.equal(p.mode, "LOCAL_CURRENCY");
  assert.equal(p.address, "TBushaDepositAddress11111111111111");
  assert.equal(p.amountText, "1001.25");
  assert.ok(world.busha.calls.includes("POST /v1/quotes") && world.busha.calls.includes("POST /v1/transfers"));

  // Busha received and converted it: recorded on the deal once; then delivered to the bank.
  const ev = (event: string, status: string) => { const raw = JSON.stringify({ event, data: { ...world.busha.transfers.get(p.partnerRef)!, status, pay_in: { blockchain_hash: `TRONHASH${p.ref}` } } }); return [raw, sign(raw)] as const; };
  assert.equal(await bushaWebhook(...ev("transfer.funds_received", "funds_received")), true);
  assert.equal(await bushaWebhook(...ev("transfer.funds_converted", "funds_converted")), true);
  p = await row(req.ref);
  assert.equal(p.status, "PAID");
  assert.equal(p.payoutNote, "Being converted and paid to the company's bank");
  let rows = await withTenant(admin.companyId, admin.userId, (tx) => tx.dealPayment.findMany({ where: { dealId: deal.id } }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amountKobo, 160_000_000n);
  await bushaWebhook(...ev("transfer.funds_delivered", "funds_delivered"));
  assert.equal((await row(req.ref)).payoutNote, "Paid to the company's bank");

  // Busha refunds the buyer: the deal payment is reversed, once.
  await bushaWebhook(...ev("transfer.funds_refunded", "funds_refunded"));
  await bushaWebhook(...ev("transfer.funds_refunded", "funds_refunded"));
  p = await row(req.ref);
  assert.equal(p.status, "REFUNDED");
  rows = await withTenant(admin.companyId, admin.userId, (tx) => tx.dealPayment.findMany({ where: { dealId: deal.id } }));
  assert.equal(rows.length, 2);
  assert.equal(rows.filter((r) => r.reversesId).length, 1);

  // A transfer Busha cancels before payment closes the request; a failure before payment marks it failed.
  const req2 = await requestCryptoPayment(admin, deal.id, { kind: "BALANCE", amount: "1,600,000", option: "USDT-TRX" }, deps(localEnv));
  const p2 = await row(req2.ref);
  world.busha.transfers.set(p2.partnerRef, { ...world.busha.transfers.get(p2.partnerRef)!, status: "cancelled" });
  assert.equal(await checkOne(p2.id, deps(localEnv)), "CANCELLED");
  const req3 = await requestCryptoPayment(admin, deal.id, { kind: "BALANCE", amount: "1,600,000", option: "USDT-TRX" }, deps(localEnv));
  const p3 = await row(req3.ref);
  const raw = JSON.stringify({ event: "transfer.failed", data: { ...world.busha.transfers.get(p3.partnerRef)!, status: "failed", error: { message: "Deposit window closed" } } });
  await bushaWebhook(raw, sign(raw));
  assert.equal((await row(req3.ref)).status, "FAILED");
});
