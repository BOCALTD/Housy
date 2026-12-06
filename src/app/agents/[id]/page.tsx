import { recordSignal } from "@/lib/services/signals";
import Link from "next/link";
import { FollowButton } from "@/components/FollowButton";
import { isFollowing } from "@/lib/services/community";
import { ProfileHero } from "@/components/ProfileHero";
import { publicMediaFor } from "@/lib/services/profile";
import { CountryBadge } from "@/components/CountryBadge";
import { countriesOfCompanies } from "@/lib/services/business-region";
import { notFound } from "next/navigation";
import { getSession } from "@/lib/auth";
import { ensureReputation, publicAgent, publicReviews } from "@/lib/services/reviews";
import { BADGES, CATEGORIES, type BadgeKey } from "@/lib/reputation-rules";
import { Field, Flash, ShowMore, sp, type SP } from "@/components/ui";
import { awardsFor } from "@/lib/services/awards";
import { PlaqueBadge } from "@/components/Awards";
import { agentTrust } from "@/lib/services/kyc";
import { TrustBadge } from "@/components/TrustBadge";
import { BadgeRow, ReviewCard, ScoreLine } from "@/components/Reputation";
import { reportReviewAction } from "../../reviews/actions";
import ShareButton from "@/components/ShareButton";
import { SignupNudge } from "@/components/SignupNudge";
import { GUEST_REVIEWS, shareText } from "@/lib/share-rules";
import { PLATFORM_NAME } from "@/lib/labels";
import { repostsBy } from "@/lib/services/reposts";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params: paramsP }: { params: Promise<{ id: string }> }) {
  const params = await paramsP;
  const a = await publicAgent(params.id);
  if (!a) return { title: "Agent not available" };
  const description = [a.headline, a.companyName ? `Agent at ${a.companyName}` : "", `See reviews and message them on ${PLATFORM_NAME}.`].filter(Boolean).join(". ");
  return {
    title: a.displayName, description, alternates: { canonical: `/agents/${a.userId}` },
    openGraph: { type: "profile", siteName: PLATFORM_NAME, title: a.displayName, description, url: `/agents/${a.userId}` },
    twitter: { card: "summary_large_image", title: a.displayName, description },
  };
}

export default async function AgentPage({ params: paramsP, searchParams: searchP }: { params: Promise<{ id: string }>; searchParams?: Promise<SP> }) {
  const params = await paramsP;
  const searchParams = await searchP;
  const agent = await publicAgent(params.id);
  if (!agent) notFound();
  const page = Math.max(0, Number(sp(searchParams, "page") ?? 0) || 0);
  const [rep, list, session, trust, media] = await Promise.all([ensureReputation("AGENT", agent.userId), publicReviews("AGENT", agent.userId, page), getSession(), agentTrust(agent.userId), publicMediaFor(agent.userId).catch(() => ({ avatarUrl: null, coverUrl: null }))]);
  if (session && session.user.id !== agent.userId) void recordSignal(session.user.id, { kind: "AGENT_VIEW", agentId: agent.userId, companyId: agent.companyId });
  const awards = (await awardsFor([agent.userId])).get(agent.userId) ?? [];
  const reposted = await repostsBy(agent.userId, 24).catch(() => []);
  const badges = (rep?.badges as string[] | undefined) ?? [];
  const comps = (rep?.components as Record<string, number> | undefined) ?? {};
  const here = `/agents/${agent.userId}`;
  const followKind = ("AGENT") as "AGENT" | "COMPANY" | "DEVELOPER";
  const followingNow = session ? await isFollowing(session.user.id, followKind, agent.userId).catch(() => false) : false;
  // Visitors who are not signed in see the newest few reviews; the rest are behind a free sign-up.
  const guest = !session;
  const rows = guest ? list.rows.slice(0, GUEST_REVIEWS) : list.rows;
  return (
    <div className="stack-lg">
      <ProfileHero name={agent.displayName} photo={media.avatarUrl} cover={media.coverUrl} eyebrow={`Agent${agent.companyName ? ` at ${agent.companyName}` : ""}`}
        title={<>{agent.displayName} <CountryBadge country={(await countriesOfCompanies([agent.companyId])).get(agent.companyId)} /></>}>
        <TrustBadge t={trust} full />
        {agent.headline ? <p className="muted">{agent.headline}</p> : null}
        <ScoreLine score={rep?.score ?? 0} count={rep?.reviewCount ?? 0} average={rep?.average ?? 0} />
        <BadgeRow badges={badges} />
        {awards.length ? <ShowMore noun="more awards" limit={3} items={awards.map((a) => <li key={a.month}><PlaqueBadge plaque={a.plaque} month={a.month} /></li>)} /> : null}
        {agent.bio ? <p style={{ whiteSpace: "pre-line", maxWidth: "65ch" }}>{agent.bio}</p> : null}
        <details className="inline"><summary>How reputation is worked out</summary>
          <p className="small">Built from verified reviews (newer and better-evidenced ones count more), how quickly new conversations are answered, completed deals, and complaints that were upheld. Paid plans, promotions and advertising are not part of it.</p>
          <ul className="timeline">
            <li>Reviews: {comps.reviews ?? 0}/100</li><li>Responsiveness: {comps.responsiveness ?? 0}/100</li><li>Experience: {comps.experience ?? 0}/100</li>
            {comps.complaintPenalty ? <li>Upheld complaints: −{comps.complaintPenalty}</li> : null}
          </ul>
          {badges.length ? <ul className="timeline">{badges.map((b) => <li key={b}><strong>{BADGES[b as BadgeKey]?.label}</strong>: {BADGES[b as BadgeKey]?.how}</li>)}</ul> : null}
        </details>
        <div className="row">
          {agent.acceptsMessages && session && session.user.id !== agent.userId ? <Link className="btn primary" href={`/messages/new?to=${agent.userId}`}>Message</Link> : null}
          {!session || session.user.id !== agent.userId ? <FollowButton kind={followKind} targetId={agent.userId} following={followingNow} signedIn={!!session} name={agent.displayName} /> : null}
          <ShareButton kind="agent" path={here} signedIn={!guest} title={agent.displayName} poster={media.avatarUrl}
            text={shareText("agent", { title: agent.displayName, place: agent.headline, details: rep && rep.reviewCount > 0 ? [`★ ${rep.average.toFixed(1)} from ${rep.reviewCount} review${rep.reviewCount === 1 ? "" : "s"}`] : [], by: agent.companyName ? `Agent at ${agent.companyName}` : "Estate agent" }, PLATFORM_NAME)} />
        </div>
      </ProfileHero>
      {guest ? <SignupNudge path={here} shared={sp(searchParams, "shared") === "1"} what={agent.displayName} perks={["Every review, badge and award", agent.acceptsMessages ? "Message them safely, without sharing your number" : "Follow them for new listings", "Save homes and get alerts"]} /> : null}
      <Flash searchParams={{ error: sp(searchParams, "error"), notice: sp(searchParams, "notice") }} />
      {reposted.length ? (
        <section className="card stack" aria-labelledby="agent-reposts-h">
          <h2 id="agent-reposts-h">Reposted ({reposted.length})</h2>
          <p className="small muted">Properties and reels {agent.displayName} put in front of their followers.</p>
          <ShowMore noun="more reposts" limit={4} items={reposted.map((r) => (
            <li key={`${r.kind}-${r.id}`} className="repost-list"><span className="repost-kind">{r.kind === "REEL" ? "Reel" : "Property"}</span><Link href={r.href}>{r.title}</Link> {r.place ? <span className="small muted">{r.place}</span> : null}</li>))} />
        </section>
      ) : null}
      <section className="card stack">
        <h2>Reviews ({list.total})</h2>
        <p className="small muted">Every review here is tied to a real conversation, viewing or deal. Areas rated: {CATEGORIES.map((c) => c.label).join(", ").toLowerCase()}.</p>
        {rows.length === 0 ? <p className="muted">No reviews yet.</p> : (
          <ul className="timeline">{rows.map((r) => (
            <li key={r.id}><ReviewCard r={r} report={session && session.user.id !== agent.userId ? (
              <details className="inline"><summary>Report this review</summary>
                <form action={reportReviewAction} className="stack"><input type="hidden" name="id" value={r.id} /><input type="hidden" name="back" value={here} />
                  <Field label="What is wrong with it?"><input name="reason" required minLength={5} maxLength={500} /></Field><button className="btn" type="submit">Report</button></form></details>
            ) : null} /></li>))}</ul>
        )}
        {guest && list.total > rows.length ? <p className="small"><Link href={`/join?next=${encodeURIComponent(here)}`}>Sign up free</Link> to read all {list.total} reviews.</p> : null}
        <div className="row between" hidden={guest}>
          {list.page > 0 ? <Link className="btn" href={`${here}?page=${list.page - 1}`}>Previous</Link> : <span />}
          {list.page + 1 < list.pages ? <Link className="btn" href={`${here}?page=${list.page + 1}`}>Next</Link> : <span />}
        </div>
      </section>
    </div>
  );
}
