/**
 * Crypto payments for property: the coins and networks Housy accepts, their official token contracts, how many confirmations
 * make a payment final, address checks, and exact amount maths in each coin's smallest unit (never floating point).
 *
 * Network codes are the conversion partner's (Busha): TRX (Tron), ETH (Ethereum), BSC (BNB Smart Chain), BASE, BTC.
 * Contracts: USDT on Tron and Ethereum from Tether, USDT on BNB Smart Chain (Binance-Peg, 18 decimals), USDC on Ethereum and
 * Base from Circle's published list. A payment of any other token, even with the same name, is never counted.
 */

export type Asset = "USDT" | "USDC" | "BTC";
export type Network = "TRX" | "ETH" | "BSC" | "BASE" | "BTC";
export type Option = {
  key: string; asset: Asset; network: Network; label: string; networkLabel: string; decimals: number;
  /** Token contract (none for Bitcoin itself). Compared case-insensitively on EVM networks, exactly on Tron. */
  contract: string | null;
  /** Confirmations after which the payment is treated as final (Tron: the network's own "confirmed" state). */
  confirmations: number;
  /** A stablecoin follows the US dollar; Bitcoin's price moves, so its amount is locked for a shorter time. */
  stable: boolean;
};

export const OPTIONS: Option[] = [
  { key: "USDT-TRX", asset: "USDT", network: "TRX", label: "USDT", networkLabel: "Tron (TRC-20)", decimals: 6, contract: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", confirmations: 1, stable: true },
  { key: "USDT-ETH", asset: "USDT", network: "ETH", label: "USDT", networkLabel: "Ethereum (ERC-20)", decimals: 6, contract: "0xdac17f958d2ee523a2206206994597c13d831ec7", confirmations: 12, stable: true },
  { key: "USDT-BSC", asset: "USDT", network: "BSC", label: "USDT", networkLabel: "BNB Smart Chain (BEP-20)", decimals: 18, contract: "0x55d398326f99059ff775485246999027b3197955", confirmations: 15, stable: true },
  { key: "USDC-ETH", asset: "USDC", network: "ETH", label: "USDC", networkLabel: "Ethereum (ERC-20)", decimals: 6, contract: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", confirmations: 12, stable: true },
  { key: "USDC-BASE", asset: "USDC", network: "BASE", label: "USDC", networkLabel: "Base", decimals: 6, contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", confirmations: 20, stable: true },
  { key: "BTC-BTC", asset: "BTC", network: "BTC", label: "Bitcoin", networkLabel: "Bitcoin", decimals: 8, contract: null, confirmations: 3, stable: false },
];

export const optionFor = (asset: string, network: string) => OPTIONS.find((o) => o.asset === asset && o.network === network) ?? null;
export const optionByKey = (key: string) => OPTIONS.find((o) => o.key === key) ?? null;
export const optionLabel = (o: Pick<Option, "label" | "networkLabel">) => `${o.label} on ${o.networkLabel}`;

/** How long a locked amount stays valid: an hour for stablecoins, 30 minutes for Bitcoin (its price moves). */
export const lockMinutes = (o: Pick<Option, "stable">) => (o.stable ? 60 : 30);

/** Payout currencies the conversion partner pays to a bank. */
export const PARTNER_CURRENCIES = ["NGN", "GHS", "KES", "USD"] as const;

// ---------- Addresses ----------

const B58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

/** A plausible receiving address for the network, or a plain instruction. (Full checksums are the wallet's job; the shape
 * check catches pasting an address for the wrong network, the commonest and costliest mistake.) */
export function addressProblem(network: Network, raw: string): string | null {
  const a = raw.trim();
  if (!a) return "Enter the wallet address";
  if (network === "TRX") return /^T/.test(a) && a.length === 34 && B58.test(a) ? null : "A Tron address starts with T and has 34 letters and numbers. Check you copied a Tron (TRC-20) address.";
  if (network === "BTC") {
    if (/^(bc1)[02-9ac-hj-np-z]{11,71}$/.test(a)) return null; // bech32 / bech32m, lower case
    if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a)) return null; // legacy and P2SH
    return "A Bitcoin address starts with bc1, 1 or 3. Check you copied a Bitcoin address.";
  }
  return /^0x[0-9a-fA-F]{40}$/.test(a) ? null : "This network uses addresses that start with 0x followed by 40 letters and numbers.";
}

/** Addresses compared the way each network does: EVM ignores case; Tron and Bitcoin legacy are case-sensitive. */
export const sameAddress = (network: Network, a: string, b: string) => (network === "TRX" || (network === "BTC" && !a.startsWith("bc1")) ? a.trim() === b.trim() : a.trim().toLowerCase() === b.trim().toLowerCase());

// ---------- Amounts ----------

/** "1234.5" (up to the coin's decimals) to smallest units. Rejects more decimals than the coin has. */
export function toBase(text: string, decimals: number): bigint {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("Enter an amount such as 1250.50");
  const [whole, frac = ""] = t.split(".");
  if (frac.length > decimals) throw new Error(`This coin has at most ${decimals} decimal places`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** Smallest units to text, without trailing zeros ("1250.5", "0.00012"). */
export function fromBase(base: bigint, decimals: number): string {
  const neg = base < 0n; let v = neg ? -base : base;
  const unit = 10n ** BigInt(decimals);
  const whole = v / unit; v %= unit;
  const frac = decimals ? v.toString().padStart(decimals, "0").replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/**
 * The crypto amount for a fiat price, rounded up to the coin's precision for display (2 places for stablecoins, 8 for
 * Bitcoin), plus a small unique tail (under 1 cent, or under 1,000 satoshi) so that this payment can be told apart from any
 * other sent to the same wallet. `pricePerCoinMicro` is the fiat price of one coin times 1,000,000, in fiat minor units.
 */
export function quoteAmount(o: Pick<Option, "decimals" | "stable">, fiatMinor: bigint, pricePerCoinMicro: bigint, tail: number): bigint {
  if (fiatMinor <= 0n || pricePerCoinMicro <= 0n) throw new Error("The price is not available right now. Try again in a minute.");
  const unit = 10n ** BigInt(o.decimals);
  // coins = fiatMinor / (pricePerCoinMicro / 1e6)  →  base = fiatMinor * unit * 1e6 / pricePerCoinMicro, rounded up
  const exact = (fiatMinor * unit * 1_000_000n + pricePerCoinMicro - 1n) / pricePerCoinMicro;
  const shownPlaces = o.stable ? 2 : 8;
  const step = 10n ** BigInt(Math.max(0, o.decimals - shownPlaces));
  const rounded = ((exact + step - 1n) / step) * step;
  // The tail sits below the shown precision for stablecoins (it shows as extra decimals), within it for Bitcoin.
  const tailStep = o.stable ? 10n ** BigInt(Math.max(0, o.decimals - 6)) : 1n;
  const t = BigInt(Math.max(1, Math.min(999, Math.floor(tail))));
  return rounded + t * tailStep;
}

/** What a received amount means against the amount asked for. Short by more than a cent's worth is underpaid. */
export function judgeAmount(o: Pick<Option, "decimals" | "stable">, expected: bigint, received: bigint): "PAID" | "UNDERPAID" | "OVERPAID" {
  if (received >= expected) return received > expected + (o.stable ? 10n ** BigInt(Math.max(0, o.decimals - 2)) : 1000n) ? "OVERPAID" : "PAID";
  return "UNDERPAID";
}

/** The fiat value of what was received, in proportion to what was asked (for an underpayment). */
export const fiatShare = (fiatMinor: bigint, expected: bigint, received: bigint) => (expected > 0n ? (fiatMinor * received) / expected : 0n);
