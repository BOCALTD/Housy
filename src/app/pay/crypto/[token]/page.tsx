import Pict from "@/components/Pict";
import type { Metadata } from "next";
import QRCode from "qrcode";
import { cryptoPaymentForBuyer } from "@/lib/services/crypto-payments";
import { rateLimit } from "@/lib/ratelimit";
import { visitorIp } from "@/lib/request-ip";
import { formatDateTime } from "@/lib/dates";
import { CopyButton } from "@/components/CopyButton";
import { Field, Flash, sp, type SP } from "@/components/ui";
import { AutoRefresh } from "@/components/AutoRefresh";
import { giveHashAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pay with crypto", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * What a buyer sees from a crypto payment link: who is asking and how much, the exact coin, network, amount and address (with a
 * QR code), how long the amount is held, and the payment's progress, refreshed every 20 seconds while it is open.
 */
export default async function CryptoPayPage({ params, searchParams: s }: { params: Promise<{ token: string }>; searchParams?: Promise<SP> }) {
  const { token } = await params;
  const searchParams = await s;
  const allowed = await rateLimit(`cryptolink:${await visitorIp()}`, 60, 60_000);
  const p = allowed ? await cryptoPaymentForBuyer(token).catch(() => null) : null;
  if (!p || p.status === "CANCELLED") {
    return (
      <section className="card art-empty" style={{ maxWidth: 560, margin: "40px auto" }}>
        <div className="art-empty-ico" aria-hidden="true"><Pict name="lock" size={34} /></div>
        <h1>This payment link has closed</h1>
        <p className="muted">It may have been cancelled or replaced. Ask whoever sent it for a new one. Do not send crypto to an address from a link that does not open here.</p>
      </section>
    );
  }
  const open = p.status === "AWAITING" || p.status === "CONFIRMING";
  const expired = p.status === "EXPIRED" || (p.status === "AWAITING" && p.expiresAt.getTime() < Date.now() && !p.option.stable);
  const qr = open && !expired ? await QRCode.toString(p.option.network === "BTC" ? `bitcoin:${p.address}?amount=${p.amount}` : p.address, { type: "svg", margin: 1, width: 220, errorCorrectionLevel: "M" }) : "";
  return (
    <div className="stack-lg" style={{ maxWidth: 620, margin: "24px auto", width: "100%" }}>
      {open ? <AutoRefresh seconds={20} /> : null}
      <div className="stack" style={{ gap: 6 }}>
        <span className="small muted">Crypto payment requested by</span>
        <h1 style={{ overflowWrap: "anywhere" }}>{p.company}</h1>
      </div>
      <Flash searchParams={{ error: sp(searchParams, "error"), notice: sp(searchParams, "notice") }} />

      <section className="card stack">
        <div className="row between" style={{ flexWrap: "wrap" }}>
          <strong style={{ fontSize: "1.6rem" }}>{p.fiat}</strong>
          {p.status === "PAID" ? <span className="pill ok">Paid</span> : p.status === "UNDERPAID" ? <span className="pill warn">Part paid</span> : p.status === "CONFIRMING" ? <span className="pill warn">Confirming</span> : expired ? <span className="pill bad">Expired</span> : p.status === "AWAITING" ? <span className="pill warn">Waiting for payment</span> : <span className="pill bad">{p.status === "REFUNDED" ? "Refunded" : "Not completed"}</span>}
        </div>
        <p className="small muted">Reference {p.ref}{p.rate ? ` · ${p.rate}` : ""}</p>
      </section>

      {p.status === "PAID" || p.status === "UNDERPAID" ? (
        <section className="card stack">
          <h2>{p.status === "PAID" ? "Thank you" : "Part of the payment arrived"}</h2>
          <p>{p.status === "PAID" ? "Your payment arrived" : "Less than the amount asked arrived"}{p.paidAt ? ` on ${formatDateTime(p.paidAt)}` : ""}. {p.company} has been told{p.status === "UNDERPAID" ? " and will tell you how to pay the rest" : ""}.</p>
          {p.txHash ? <p className="small muted" style={{ overflowWrap: "anywhere" }}>Transaction {p.txHash}</p> : null}
        </section>
      ) : expired ? (
        <section className="card stack">
          <h2>This amount is no longer held</h2>
          <p>The price was held until {formatDateTime(p.expiresAt)}. Do not send to this address now: ask {p.company} for a new link with today&apos;s amount.</p>
        </section>
      ) : p.status === "CONFIRMING" ? (
        <section className="card stack" role="status">
          <h2>Payment seen, confirming</h2>
          <p>Your payment is on the network. It counts once it has {p.needed} {p.needed === 1 ? "confirmation" : "confirmations"}{p.confirmations ? ` (it has ${p.confirmations} so far)` : ""}. This page updates by itself.</p>
        </section>
      ) : open ? (
        <section className="card stack" aria-labelledby="send-h">
          <h2 id="send-h">Send exactly this</h2>
          <div className="crypto-pay">
            <div className="crypto-qr">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`} alt="QR code of the address to pay" width={220} height={220} /></div>
            <dl className="stack" style={{ gap: 10, margin: 0, minWidth: 0 }}>
              <div><dt className="small muted">Coin and network</dt><dd style={{ margin: 0 }}><strong>{p.label}</strong></dd></div>
              <div><dt className="small muted">Amount</dt><dd style={{ margin: 0 }}><strong className="crypto-amount">{p.amount} {p.option.asset}</strong></dd></div>
              <div><dt className="small muted">To this address</dt><dd style={{ margin: 0 }}><code className="crypto-address">{p.address}</code></dd></div>
              {p.memo ? <div><dt className="small muted">Memo (required)</dt><dd style={{ margin: 0 }}><code className="crypto-address">{p.memo}</code></dd></div> : null}
            </dl>
          </div>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <CopyButton text={p.amount} label="Copy amount" done="Amount copied" />
            <CopyButton text={p.address} label="Copy address" done="Address copied" />
            {p.memo ? <CopyButton text={p.memo} label="Copy memo" done="Memo copied" /> : null}
          </div>
          <div className="flash notice stack" style={{ gap: 6 }}>
            <strong>Before you send</strong>
            <span>Send only {p.option.label} on <strong>{p.option.networkLabel}</strong>. Another coin, or the same coin on another network, cannot be recovered.</span>
            <span>Send the exact amount{p.option.stable ? ", including the last decimals: they identify your payment" : ""}. If your wallet or exchange takes a fee, add it on top so the full amount arrives.</span>
            <span>The amount is held until <strong>{formatDateTime(p.expiresAt)}</strong>.{p.mode === "LOCAL_CURRENCY" ? ` ${p.company} receives it in their local currency through Busha, a licensed exchange.` : ` It goes straight to ${p.company}'s own wallet; Housy never holds it.`}</span>
          </div>
          {p.canGiveHash ? (
            <form action={giveHashAction} className="stack">
              <input type="hidden" name="token" value={token} />
              <Field label="Sent it? Paste the transaction ID (optional)" hint="It starts with 0x. Your payment is found faster with it."><input name="hash" inputMode="text" autoComplete="off" spellCheck={false} maxLength={80} placeholder="0x…" /></Field>
              <div><button className="btn" type="submit">Check my payment</button></div>
            </form>
          ) : <p className="small muted">This page checks for your payment by itself every 20 seconds.</p>}
        </section>
      ) : (
        <section className="card stack"><p>This payment did not complete. Ask {p.company} for a new link before sending anything.</p></section>
      )}
      <p className="small muted">Housy never asks you to pay anywhere else. If someone asks you to send crypto to a different address, stop and contact Housy support.</p>
    </div>
  );
}
