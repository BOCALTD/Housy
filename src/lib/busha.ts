/**
 * Busha, the licensed conversion partner for sellers who want crypto converted to their local currency. Built from Busha's
 * published OpenAPI specification (github.com/bushaHQ/openapi) and developer guides:
 *
 *  - Each seller company gets its own Busha customer profile (business). Busha checks their identity on its own page (a KYC
 *    link); the seller's bank is a Busha recipient on that profile. Requests "on behalf of" the seller send X-BU-PROFILE-ID.
 *  - A payment is a quote (crypto in at an address on a network, the seller's bank out) and a transfer made from it; the
 *    transfer's pay_in gives the deposit address the buyer pays. Busha converts on arrival and pays the seller's bank.
 *  - Busha's webhooks are signed: x-bu-signature is base64(HMAC-SHA256(raw body, webhook secret)).
 *
 * Housy never holds the money: it reaches the seller's own Busha profile and leaves for their bank from there.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export type BushaEnv = { secret: string; sandbox: boolean };
type Fetch = typeof fetch;
export const bushaBase = (env: BushaEnv) => (env.sandbox ? "https://api.sandbox.busha.so" : "https://api.busha.io");

export class BushaError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function call<T>(env: BushaEnv, f: Fetch, method: "GET" | "POST", path: string, o: { profile?: string; body?: unknown } = {}): Promise<T> {
  if (!env.secret) throw new BushaError("Converting to local currency is not connected yet. The platform administrator connects it in Admin, Connections.", 0);
  const res = await f(`${bushaBase(env)}${path}`, {
    method, signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${env.secret}`, accept: "application/json", ...(o.body ? { "content-type": "application/json" } : {}), ...(o.profile ? { "X-BU-PROFILE-ID": o.profile } : {}) },
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  const text = await res.text();
  let json: { status?: string; message?: string; data?: unknown; error?: { message?: string } } = {};
  try { json = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  if (!res.ok || json.status === "error") {
    // The partner's own words go to the server log; people see a plain instruction.
    console.error("busha", method, path.split("?")[0], res.status, String(json.error?.message ?? json.message ?? "").slice(0, 300));
    throw new BushaError(res.status >= 400 && res.status < 500 && res.status !== 429
      ? "The conversion partner could not accept these details. Check them and try again."
      : "The conversion partner is not answering right now. Try again in a few minutes.", res.status);
  }
  return json.data as T;
}

// ---------- The seller's profile and bank ----------

export type BushaCustomer = { id: string; status: string; kyc_status?: string; requirements_due?: string[] };

/** A business customer profile for a seller company. Busha's own identity check (the KYC link) collects the rest. */
export function createBusinessCustomer(env: BushaEnv, c: { email: string; phone: string; country: string; businessName: string; incorporatedOn: string; addressLine: string; city: string; state: string; postalCode: string }, f: Fetch = fetch) {
  const [y, m, d] = c.incorporatedOn.split("-");
  return call<BushaCustomer>(env, f, "POST", "/v1/customers", { body: {
    type: "business", email: c.email, phone: c.phone, country_id: c.country, has_accepted_terms: true,
    business_name: c.businessName, business_incorporation_date: c.incorporatedOn, birth_date: `${d}-${m}-${y}`,
    address: { address_line_1: c.addressLine, city: c.city, state: c.state, postal_code: c.postalCode, country_id: c.country },
  } });
}
export const getCustomer = (env: BushaEnv, id: string, f: Fetch = fetch) => call<BushaCustomer>(env, f, "GET", `/v1/customers/${encodeURIComponent(id)}`);
export const kycLink = (env: BushaEnv, id: string, f: Fetch = fetch) => call<{ url: string }>(env, f, "POST", `/v1/customers/${encodeURIComponent(id)}/kyc-link`);

export const listBanks = (env: BushaEnv, currency: string, country: string, f: Fetch = fetch) =>
  call<{ name: string; code: string }[]>(env, f, "GET", `/v1/banks?currency=${encodeURIComponent(currency)}&country=${encodeURIComponent(country)}`);

export const resolveBank = (env: BushaEnv, profile: string, b: { currency: string; country: string; bankCode: string; accountNumber: string }, f: Fetch = fetch) =>
  call<{ account_name: string; bank_name?: string }>(env, f, "POST", "/v1/recipients/resolve-bank-account", { profile, body: { country_id: b.country, currency_id: b.currency, channel: "bank_transfer", bank_code: b.bankCode, account_number: b.accountNumber } });

/** The seller's naira bank account as a recipient on their own profile. */
export const createBankRecipient = (env: BushaEnv, profile: string, b: { currency: "NGN"; country: "NG"; bankName: string; bankCode: string; accountNumber: string; accountName: string }, f: Fetch = fetch) =>
  call<{ id: string }>(env, f, "POST", "/v1/recipients", { profile, body: { currency: b.currency, country_code: b.country, type: "ngn_bank", bank_name: b.bankName, bank_code: b.bankCode, account_number: b.accountNumber, account_name: b.accountName } });

// ---------- Payments ----------

export type BushaTransfer = {
  id: string; status: string; quote_id?: string; reference?: string;
  source_currency: string; target_currency: string; source_amount: string; target_amount: string;
  rate?: { rate?: string };
  pay_in?: { type?: string; address?: string; network?: string; memo?: string; expires_at?: string | null; blockchain_hash?: string };
  pay_out?: { type?: string; recipient_id?: string };
  error?: { code?: string; message?: string };
};

/**
 * A payment on the seller's behalf: the buyer pays `asset` on `network` to the address Busha gives; Busha converts it and pays
 * `targetAmount` of `payoutCurrency` to the seller's bank recipient. Quotes last 3 minutes, so the transfer is made at once.
 */
export async function startConversion(env: BushaEnv, profile: string, p: { asset: string; network: string; payoutCurrency: string; targetAmount: string; recipientId: string; reference: string }, f: Fetch = fetch): Promise<BushaTransfer> {
  const quote = await call<{ id: string }>(env, f, "POST", "/v1/quotes", { profile, body: {
    source_currency: p.asset, target_currency: p.payoutCurrency, target_amount: p.targetAmount, reference: p.reference,
    pay_in: { type: "address", network: p.network }, pay_out: { type: "bank_transfer", recipient_id: p.recipientId },
  } });
  return call<BushaTransfer>(env, f, "POST", "/v1/transfers", { profile, body: { quote_id: quote.id } });
}
export const getTransfer = (env: BushaEnv, profile: string, id: string, f: Fetch = fetch) => call<BushaTransfer>(env, f, "GET", `/v1/transfers/${encodeURIComponent(id)}`, { profile });

// ---------- Webhooks ----------

/** Busha's signature: base64 of HMAC-SHA256 over the raw request body with the webhook secret, compared in constant time. */
export function bushaSignatureOk(rawBody: string, header: string | null, secret: string): boolean {
  if (!header || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  let given: Buffer;
  try { given = Buffer.from(header.trim(), "base64"); } catch { return false; }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** What a transfer's status means for the buyer's payment and the seller's payout. */
export function transferMeaning(status: string): { paid: boolean; payout: "pending" | "delivered" | "failed" | "refunded" | null; cancelled: boolean } {
  switch (status) {
    case "funds_received": case "funds_converted": case "outgoing_payment_sent": case "processing": return { paid: status !== "processing", payout: "pending", cancelled: false };
    case "funds_delivered": case "completed": return { paid: true, payout: "delivered", cancelled: false };
    // A failure says nothing about whether the buyer's money arrived: the caller decides from what it already recorded.
    case "funds_not_delivered": case "failed": return { paid: false, payout: "failed", cancelled: false };
    case "funds_refunded": case "reverse_fund_conversion": return { paid: false, payout: "refunded", cancelled: false };
    case "cancelled": return { paid: false, payout: null, cancelled: true };
    default: return { paid: false, payout: null, cancelled: false };
  }
}
