import Link from "next/link";
import { recentErrorCount } from "@/lib/services/error-reports";
import { requirePlatformAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { reviewQueue } from "@/lib/services/listings";
import { listingRiskFlags } from "@/lib/services/listing-risk";
import { verificationMetrics } from "@/lib/services/verification";
import { formatKobo } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import { humanize } from "@/lib/labels";
import { EnumOptions, Field, Flash, Pill, ShowMore, sp, type SP } from "@/components/ui";
import { mfaStatus } from "@/lib/services/account";
import { addProviderMemberAction, approveListingAction, leadStatusAction, rejectListingAction, removeProviderMemberAction, saveProviderAction } from "./actions";
import { providerMembers } from "@/lib/services/portals";

export const metadata = { title: "Platform admin" };
export const dynamic = "force-dynamic";

function pct(a: number, b: number) {
  return b ? `${((a / b) * 100).toFixed(1)}%` : "—";
}

export default async function AdminPage({ searchParams: searchP }: { searchParams?: Promise<SP> }) {
  const searchParams = await searchP;
  const admin = await requirePlatformAdmin();
  const [mfa, queue, metrics, providers, leads, members] = await Promise.all([
    mfaStatus(admin.id),
    reviewQueue(admin.id),
    verificationMetrics(),
    prisma.serviceProvider.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.providerLead.findMany({ orderBy: { createdAt: "desc" }, take: 50, include: { provider: { select: { shortName: true } } } }),
    providerMembers(admin.id),
  ]);
  const crashes = await recentErrorCount(admin.id).catch(() => 0);
  const flags = await listingRiskFlags(admin.id, queue).catch(() => new Map<string, { code: string; level: "high" | "medium"; text: string }[]>());

  return (
    <div className="stack-lg">
      <div className="stack" style={{ gap: 4 }}>
        <p className="eyebrow">Platform Super Super Admin</p>
        <h1>Platform administration</h1>
        <p className="small"><Link href="/admin/companies">Companies</Link> · <Link href="/admin/cases">Trust and Safety cases</Link> · <Link href="/admin/reference">Reference data</Link> · <Link href="/admin/kyc">Identity and business checks</Link> · <Link href="/admin/partners">Partners</Link> · <Link href="/admin/plans">Plans, subscriptions and messaging limits</Link> · <Link href="/admin/collaborations">Collaborations</Link> · <Link href="/admin/moderation">Message reports</Link> · <Link href="/admin/rewards">Rewards</Link> · <Link href="/admin/referrals">Referrals</Link> · <Link href="/admin/vacancies">Vacancy reports</Link> (<Link href="/admin/vacancies/map">map</Link>) · <Link href="/admin/promotions">Promotions</Link> · <Link href="/admin/feedback">Ratings</Link> · <Link href="/admin/reviews">Review moderation</Link> · <Link href="/admin/awards">Top Agent awards</Link> · <Link href="/admin/completed">Completed deals</Link> · <Link href="/admin/reels">Reel moderation</Link> · <Link href="/admin/music">Music library</Link> · <Link href="/admin/notifications">Notifications and email</Link> · <Link href="/admin/payments">Payments</Link> · <Link href="/admin/finance">Finance</Link> · <Link href="/admin/ai">Assistant</Link> · <Link href="/admin/ads">Advertising</Link> · <Link href="/admin/launch">Launch readiness</Link> · <Link href="/admin/errors">Crash reports</Link></p>
      </div>
      <Flash searchParams={{ error: sp(searchParams, "error"), notice: sp(searchParams, "notice") }} />
      {crashes > 0 ? <div className="flash warning" role="status">{crashes} {crashes === 1 ? "crash was" : "crashes were"} reported in the last day. <Link href="/admin/errors">See crash reports</Link></div> : null}
      {mfa.enabled ? null : <div className="flash error" role="alert">Your administrator account has no second step at sign-in. <Link href="/me/security">Turn on two-step sign-in</Link> before real companies are onboarded.</div>}

      <section className="card">
        <h2>Listings awaiting review ({queue.length})</h2>
        {queue.length === 0 ? <p className="muted">No listings are waiting for review.</p> : (
          <>
            <p className="small muted">Flags are prompts to look closer, worked out from the listing, its photos and similar listings. They decide nothing: you approve or return every listing.</p>
            <ShowMore noun="more listings" limit={6} items={[...queue].sort((a, b) => (flags.get(b.id)?.length ?? 0) - (flags.get(a.id)?.length ?? 0)).map((l) => {
              const f = flags.get(l.id) ?? [];
              return (
                <li key={l.id}>
                  <div className="stack" style={{ gap: 8, width: "100%" }}>
                    <div>
                      <strong>{l.title}</strong> <span className="mono small muted">{l.publicRef}</span>
                      <div className="small muted">{l.companyName} · {humanize(l.purpose)} · {formatKobo(l.priceKobo)} · {l.city}, {l.state}</div>
                    </div>
                    {f.length ? (
                      <ul className="risk-flags" aria-label="Things to check">
                        {f.map((x) => <li key={x.code} className={`risk-${x.level}`}><span className={`pill ${x.level === "high" ? "bad" : "warn"}`}>{x.level === "high" ? "Check first" : "Check"}</span> {x.text}</li>)}
                      </ul>
                    ) : <span className="small muted">Nothing unusual found.</span>}
                    {l.description ? <details className="inline"><summary>Description</summary><p className="small" style={{ maxWidth: "70ch" }}>{l.description}</p></details> : null}
                    <form action={approveListingAction} className="row">
                      <input type="hidden" name="listingId" value={l.id} />
                      <input name="note" placeholder="Review note (required to return)" aria-label="Review note"
                             style={{ flex: "1 1 240px", border: "1px solid var(--line)", borderRadius: 9, padding: "8px 10px", background: "var(--surface)" }} />
                      <button className="btn" formAction={rejectListingAction} type="submit">Return to company</button>
                      <button className="btn primary" type="submit">Approve and publish</button>
                    </form>
                  </div>
                </li>
              );
            })} />
          </>
        )}
      </section>

      <section className="card table-wrap">
        <h2>Verification recommendations</h2>
        <table>
          <thead><tr><th>Metric</th><th className="r">Count</th><th>Rate</th></tr></thead>
          <tbody>
            <tr><td>Modal impressions</td><td className="r">{metrics.impressions}</td><td></td></tr>
            <tr><td className="muted">Shown with Yes preselected (never counted as interest)</td><td className="r muted">{metrics.preselectedShown}</td><td className="muted small">Every impression</td></tr>
            <tr><td>Confirmed interest</td><td className="r">{metrics.confirmedInterest}</td><td>{pct(metrics.confirmedInterest, metrics.impressions)} of impressions</td></tr>
            <tr><td>Not interested</td><td className="r">{metrics.declined}</td><td>{pct(metrics.declined, metrics.impressions)}</td></tr>
            <tr><td>Maybe later or closed</td><td className="r">{metrics.later}</td><td>{pct(metrics.later, metrics.impressions)}</td></tr>
            <tr><td>Requests submitted with consent</td><td className="r">{metrics.leads}</td><td>{pct(metrics.leads, metrics.confirmedInterest)} of confirmed interest</td></tr>
            <tr><td>Provider follow-ups</td><td className="r">{metrics.followedUp}</td><td>{pct(metrics.followedUp, metrics.leads)} of requests</td></tr>
          </tbody>
        </table>
      </section>

      <section className="card table-wrap" id="leads">
        <h2>Verification requests</h2>
        {leads.length === 0 ? <p className="muted">No requests yet.</p> : (
          <table>
            <thead><tr><th>Ref</th><th>Provider</th><th>Property</th><th>Requester</th><th>Received</th><th>Status</th></tr></thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id}>
                  <td className="mono">{l.ref}</td>
                  <td>{l.provider.shortName}</td>
                  <td className="mono">{l.listingRef}</td>
                  <td>{l.name}<div className="small muted">{humanize(l.contactMethod)}: {l.contactValue}</div></td>
                  <td className="small">{formatDateTime(l.createdAt)}</td>
                  <td>
                    {l.status === "WITHDRAWN" ? <Pill status="WITHDRAWN" /> : (
                      <form action={leadStatusAction} className="row">
                        <input type="hidden" name="leadId" value={l.id} />
                        <select name="status" defaultValue={l.status} aria-label={`Status for ${l.ref}`}>
                          <EnumOptions values={["SUBMITTED", "CONTACTED", "IN_PROGRESS", "CLOSED", "DECLINED"]} />
                        </select>
                        <button className="btn small" type="submit">Save</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card stack" id="providers">
        <h2>Verification providers</h2>
        <p className="small muted">Show only approved, verified information. Use Affiliated when the provider shares owners or directors with the platform operator. A provider is recommended to buyers only once it has been vetted through the <a href="/admin/verification">verification network</a>; approving it here alone does not.</p>
        {[...providers, null].map((p) => (
          <details key={p?.id ?? "new"} className="inline" open={providers.length === 0 && !p}>
            <summary>
              {p ? <>{p.name} <Pill status={p.status} /> <span className="pill disc">{humanize(p.placement)}</span>{p.featured ? <span className="pill brand">Featured</span> : null}</> : "Add a provider"}
            </summary>
            <form action={saveProviderAction} className="stack">
              <input type="hidden" name="id" value={p?.id ?? ""} />
              <div className="fields">
                <Field label="Company name"><input name="name" required defaultValue={p?.name ?? ""} /></Field>
                <Field label="Short name" hint="Shown on the logo tile."><input name="shortName" required maxLength={12} defaultValue={p?.shortName ?? ""} /></Field>
              </div>
              <Field label="Approved profile"><textarea name="profile" rows={3} defaultValue={p?.profile ?? ""} /></Field>
              <Field label="Services" hint="One per line."><textarea name="services" rows={3} defaultValue={p?.services ?? ""} /></Field>
              <div className="fields">
                <Field label="Coverage areas"><input name="coverage" defaultValue={p?.coverage ?? ""} /></Field>
                <Field label="Profile link"><input name="link" placeholder="https://" defaultValue={p?.link ?? ""} /></Field>
              </div>
              <div className="fields">
                <Field label="Approval"><select name="status" defaultValue={p?.status ?? "PENDING"}><EnumOptions values={["PENDING", "APPROVED", "SUSPENDED"]} /></select></Field>
                <Field label="Placement label"><select name="placement" defaultValue={p?.placement ?? "EDITORIAL"}><EnumOptions values={["SPONSORED", "AFFILIATED", "EDITORIAL"]} /></select></Field>
              </div>
              <label className="check"><input type="checkbox" name="featured" defaultChecked={p?.featured ?? false} /><span>Featured provider in the buyer modal</span></label>
              <div className="row"><button className="btn primary" type="submit">Save provider</button></div>
            </form>
            {p ? (
              <div className="stack" style={{ marginTop: 12 }}>
                <h3>Provider portal access</h3>
                <p className="small muted">People here see the requests sent to {p.shortName} once the provider is approved. Add only people the provider has confirmed in writing.</p>
                {members.filter((m) => m.providerId === p.id).map((m) => (
                  <form key={m.id} action={removeProviderMemberAction} className="row between">
                    <input type="hidden" name="id" value={m.id} />
                    <span>{m.user?.name ?? "Unknown"} <span className="small muted">{m.user?.email}</span></span>
                    <button className="btn danger" type="submit" data-confirm="Remove this person from the provider?" data-confirm-body="They lose access to the provider&#x27;s checks straight away." data-confirm-ok="Remove">Remove</button>
                  </form>
                ))}
                <form action={addProviderMemberAction} className="row">
                  <input type="hidden" name="providerId" value={p.id} />
                  <input name="email" type="email" required placeholder="Their account email" aria-label={`Add a person to ${p.shortName}`} style={{ flex: "1 1 200px", minWidth: 0, maxWidth: "100%" }} />
                  <button className="btn" type="submit">Add person</button>
                </form>
              </div>
            ) : null}
          </details>
        ))}
      </section>
    </div>
  );
}
