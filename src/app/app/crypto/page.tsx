import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { companyCryptoPayments, cryptoSetup, partnerBanks } from "@/lib/services/crypto-payments";
import { platformConfig } from "@/lib/services/platform-config";
import { OPTIONS, optionFor, optionLabel } from "@/lib/crypto-rules";
import { formatMoney } from "@/lib/regions";
import { formatDateTime } from "@/lib/dates";
import { Field, Flash, Pill, ShowMore, sp, type SP } from "@/components/ui";
import { QuickFilter } from "@/components/QuickFilter";
import { choiceAction, partnerBankAction, partnerRefreshAction, partnerStartAction, walletsAction } from "./actions";

export const metadata = { title: "Crypto payments" };
export const dynamic = "force-dynamic";

const STATUS_WORDS: Record<string, [string, string]> = {
  AWAITING: ["Waiting", "PENDING"], CONFIRMING: ["Confirming", "PENDING"], PAID: ["Paid", "ACTIVE"], UNDERPAID: ["Part paid", "PENDING"],
  EXPIRED: ["Expired", "SUSPENDED"], FAILED: ["Failed", "SUSPENDED"], REFUNDED: ["Refunded", "SUSPENDED"], CANCELLED: ["Cancelled", "SUSPENDED"],
};

/**
 * How the company takes crypto for property: to its own wallets, or converted to naira and paid to its bank through Busha.
 * Requests are made on each deal; every request and its progress is listed here.
 */
export default async function CryptoPage({ searchParams: searchP }: { searchParams?: Promise<SP> }) {
  const searchParams = await searchP;
  const m = await requireMember("crm.view");
  const admin = can(m.role, "settings.manage");
  const [s, rows, cfg] = await Promise.all([cryptoSetup(m), companyCryptoPayments(m), platformConfig()]);
  const local = s.setup?.mode === "LOCAL_CURRENCY";
  const banks = admin && local && s.platform.partner && s.setup?.partnerCustomerId ? await partnerBanks(m).catch(() => []) : [];
  const commission = cfg.commissionBps.CRYPTO;
  const partnerPill = s.setup?.partnerStatus === "verified" ? <Pill status="ACTIVE" label="Identity approved" /> : s.setup?.partnerStatus === "rejected" ? <Pill status="SUSPENDED" label="Not approved" /> : s.setup?.partnerCustomerId ? <Pill status="PENDING" label={s.setup.partnerStatus === "in_review" ? "Being reviewed" : "Identity check not finished"} /> : null;

  return (
    <div className="stack-lg" style={{ maxWidth: 900 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1>Crypto payments</h1>
        <p className="muted">Buyers anywhere can pay for property in USDT, USDC or Bitcoin. Choose how you receive it: as crypto in your own wallets, or converted to naira and paid to your bank. Housy never holds the money.</p>
      </div>
      <Flash searchParams={{ error: sp(searchParams, "error"), notice: sp(searchParams, "notice") }} />

      {!s.platform.enabled ? (
        <p className="flash notice" role="status">Crypto payments are not switched on for Housy yet. The platform administrator switches them on in Admin, Connections.</p>
      ) : null}

      <section className="card stack" aria-labelledby="choice-h">
        <div className="row between" style={{ flexWrap: "wrap" }}>
          <h2 id="choice-h">How you are paid</h2>
          {s.options.length ? <Pill status="ACTIVE" label={`Ready: ${s.options.length} ${s.options.length === 1 ? "option" : "options"}`} /> : <Pill status="PENDING" label="Not ready yet" />}
        </div>
        {admin ? (
          <form action={choiceAction} className="stack">
            <label className="check"><input type="checkbox" name="enabled" defaultChecked={s.setup?.enabled ?? false} /> Take crypto payments for property</label>
            <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="small muted">Receive it as</legend>
              <label className="check"><input type="radio" name="mode" value="WALLET" defaultChecked={!local} /> <span><strong>Crypto, in my own wallets</strong><br /><span className="small muted">The buyer pays straight to your wallet; Housy checks the blockchain and records the payment on the deal. Works worldwide.</span></span></label>
              <label className="check"><input type="radio" name="mode" value="LOCAL_CURRENCY" defaultChecked={local} disabled={!s.platform.partner || !s.partnerCurrencyOk} /> <span><strong>Naira, paid to my bank</strong><br /><span className="small muted">{!s.platform.partner ? "Not connected on Housy yet." : !s.partnerCurrencyOk ? "For companies paid in naira for now." : "Busha, a licensed exchange, converts the buyer's crypto and pays your bank. You verify your company with Busha once."}</span></span></label>
            </fieldset>
            <div><button className="btn primary" type="submit" data-confirm="Save how you are paid in crypto?" data-confirm-body="New payment requests use this choice. Requests already sent keep theirs." data-confirm-ok="Save" data-confirm-tone="default">Save</button></div>
          </form>
        ) : (
          <p>{!s.setup?.enabled ? "Crypto payments are off for your company." : local ? "Buyers' crypto is converted and paid to the company's bank." : "Buyers pay straight to the company's own wallets."} Only the company administrator can change this.</p>
        )}
        {commission > 0 ? <p className="small muted">Housy&apos;s commission on crypto payments is {(commission / 100).toString()}%, invoiced monthly under Billing.</p> : null}
      </section>

      {!local ? (
        <section className="card stack" aria-labelledby="wallets-h">
          <h2 id="wallets-h">Your wallets</h2>
          <p className="small muted">Paste the receiving address for each coin you accept, from a wallet or exchange account you control. Check each one carefully: crypto sent to a wrong address cannot be recovered.</p>
          {admin ? (
            <form action={walletsAction} className="stack">
              {OPTIONS.map((o) => {
                const w = s.wallets.find((x) => x.asset === o.asset && x.network === o.network);
                const watchable = s.platform.watchable.includes(o.key);
                return (
                  <div key={o.key} className="wallet-row">
                    <div><strong>{o.label}</strong><div className="small muted">{o.networkLabel}{watchable ? "" : " · not available on Housy yet"}</div></div>
                    <Field label={`${optionLabel(o)} address`}><input name={o.key} defaultValue={w?.address ?? ""} autoComplete="off" spellCheck={false} maxLength={120} placeholder={o.network === "TRX" ? "T…" : o.network === "BTC" ? "bc1…" : "0x…"} disabled={!watchable && !w} /></Field>
                  </div>
                );
              })}
              <div><button className="btn primary" type="submit" data-confirm="Save these wallet addresses?" data-confirm-body="Buyers will be shown these addresses. Check each one is yours and on the right network." data-confirm-ok="Save wallets" data-confirm-tone="default">Save wallets</button></div>
            </form>
          ) : s.wallets.length ? <ul className="stack" style={{ margin: 0, paddingLeft: 18 }}>{s.wallets.map((w) => <li key={`${w.asset}-${w.network}`}>{optionLabel(optionFor(w.asset, w.network)!)}: …{w.address.slice(-8)}</li>)}</ul> : <p className="muted">No wallets yet.</p>}
        </section>
      ) : (
        <section className="card stack" aria-labelledby="partner-h">
          <div className="row between" style={{ flexWrap: "wrap" }}><h2 id="partner-h">Your Busha account</h2>{partnerPill}</div>
          {s.platform.partnerSandbox ? <p className="small muted">Housy is connected to Busha&apos;s test environment: no real money moves.</p> : null}
          {!s.setup?.partnerCustomerId ? (
            admin ? (
              <form action={partnerStartAction} className="stack">
                <p className="small muted">Step 1 of 2. Busha opens an account for your company and checks your company&apos;s identity on its own secure page.</p>
                <div className="fields">
                  <Field label="Company email"><input name="email" type="email" required defaultValue={s.company.contactEmail} /></Field>
                  <Field label="Company phone" hint="With the country code, such as +2348012345678"><input name="phone" type="tel" inputMode="tel" required defaultValue={s.company.contactPhone} /></Field>
                  <Field label="Date the company was registered"><input name="incorporatedOn" type="date" required /></Field>
                  <Field label="Address"><input name="addressLine" required autoComplete="street-address" /></Field>
                  <Field label="City"><input name="city" required autoComplete="address-level2" /></Field>
                  <Field label="State"><input name="state" required autoComplete="address-level1" /></Field>
                  <Field label="Postal code (optional)"><input name="postalCode" autoComplete="postal-code" /></Field>
                </div>
                <div><button className="btn primary" type="submit" data-confirm="Open your company's account with Busha?" data-confirm-body="Your company's name and these details are sent to Busha, which then checks your identity on its own page." data-confirm-ok="Continue to Busha" data-confirm-tone="default">Continue to Busha</button></div>
              </form>
            ) : <p className="muted">The company administrator sets this up.</p>
          ) : (
            <>
              {s.setup.partnerStatus !== "verified" && admin ? (
                <div className="row" style={{ flexWrap: "wrap" }}>
                  <form action={partnerStartAction}><button className="btn primary" type="submit">Open the identity check</button></form>
                  <form action={partnerRefreshAction}><button className="btn" type="submit">Check where it stands</button></form>
                </div>
              ) : null}
              <div className="stack" style={{ gap: 6 }}>
                <strong>Step 2 of 2: your bank</strong>
                {s.setup.bankLabel ? <p>Payouts go to <strong>{s.setup.bankLabel}</strong>.</p> : <p className="small muted">The naira account Busha pays converted crypto into. It must be in your company&apos;s name.</p>}
                {admin ? (
                  <form action={partnerBankAction} className="stack">
                    <div className="fields">
                      <Field label="Bank"><select name="bankCode" required defaultValue=""><option value="" disabled>Choose the bank</option>{banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select></Field>
                      <Field label="Account number"><input name="accountNumber" inputMode="numeric" pattern="\d{10}" maxLength={10} required autoComplete="off" /></Field>
                    </div>
                    <div><button className="btn" type="submit" data-confirm="Save this bank account for payouts?" data-confirm-body="Busha looks up the account name first. Converted crypto is paid here from now on." data-confirm-ok="Save bank" data-confirm-tone="default">{s.setup.bankLabel ? "Change bank" : "Save bank"}</button></div>
                  </form>
                ) : null}
              </div>
            </>
          )}
        </section>
      )}

      <section className="card stack" aria-labelledby="list-h">
        <h2 id="list-h">Payment requests ({rows.length})</h2>
        <p className="small muted">Request a crypto payment from a deal&apos;s page: open the deal, then &ldquo;Request crypto payment&rdquo;. You share the link it gives you with the buyer.</p>
        {rows.length === 0 ? <p className="muted">None yet.</p> : (
          <QuickFilter label="Search crypto payments" placeholder="Reference, deal, buyer, coin or status">
            <ShowMore limit={8} noun="more requests" items={rows.map((r) => {
              const o = optionFor(r.asset, r.network);
              const [word, tone] = STATUS_WORDS[r.status] ?? [r.status, "PENDING"];
              return (
                <li key={r.id} className="stack" style={{ gap: 4 }}>
                  <div className="row between" style={{ flexWrap: "wrap" }}><strong>{formatMoney(r.fiatMinor, r.fiatCurrency)}</strong><Pill status={tone} label={word} /></div>
                  <span className="small">{r.amountText} {o ? optionLabel(o) : r.asset} · {r.ref}{r.deal ? <> · <Link href={`/app/deals/${r.deal.id}`}>{r.deal.ref} {r.deal.title}</Link></> : null}</span>
                  <span className="small muted">{r.buyerName ? `${r.buyerName} · ` : ""}{formatDateTime(r.createdAt)}{r.paidAt ? ` · paid ${formatDateTime(r.paidAt)}` : ""}{r.payoutNote ? ` · ${r.payoutNote}` : ""}</span>
                </li>
              );
            })} />
          </QuickFilter>
        )}
      </section>
    </div>
  );
}
