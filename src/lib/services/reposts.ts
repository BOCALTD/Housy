import { withPublic, withUser, type Tx } from "../db";
import { rateLimit } from "../ratelimit";
import { system } from "./rewards";
import { notify } from "./notifications";
import { MAX_ALERT_RECIPIENTS } from "../notification-rules";

// Reposting puts someone else's property or reel in front of the people who follow you on Housy: it shows in their reels
// "Following" tab (for reels), on your profile and under "Reposted by you". One repost per person per item; the same again takes it
// back. Sharing is the other thing: it sends a link out of Housy (WhatsApp, email…). You cannot repost what is yours.

export type RepostKind = "LISTING" | "REEL";
export type RepostState = { reposts: number; mine: boolean };

async function limited(key: string, n: number) {
  if (!(await rateLimit(key, n, 3600_000))) throw new Error("You are doing that very quickly. Please wait a little and try again.");
}

/** The item, if the public can see it, with who it belongs to (to stop people reposting their own and to tell the owner). */
async function target(tx: Tx, kind: RepostKind, id: string) {
  if (kind === "REEL") {
    const r = await tx.reel.findFirst({ where: { id, status: "PUBLISHED" }, select: { id: true, authorId: true, companyId: true, caption: true } });
    if (!r) throw new Error("This reel is not available");
    return { ownerId: r.authorId as string | null, companyId: r.companyId as string | null, title: r.caption.slice(0, 120) || "your reel", link: `/reels/${r.id}` };
  }
  const l = await tx.listing.findFirst({ where: { id, status: "PUBLISHED" }, select: { publicRef: true, postedById: true, companyId: true, title: true } });
  if (!l) throw new Error("This property is no longer available");
  return { ownerId: l.postedById, companyId: l.companyId, title: l.title, link: `/properties/${l.publicRef}` };
}

/** Whether this item is the person's own (they posted it, or it belongs to a company they work for). */
async function isOwn(tx: Tx, userId: string, t: { ownerId: string | null; companyId: string | null }) {
  if (t.ownerId === userId) return true;
  if (!t.companyId) return false;
  return !!(await tx.membership.findFirst({ where: { userId, companyId: t.companyId, status: "ACTIVE" }, select: { id: true } }));
}

async function stateIn(tx: Tx, kind: RepostKind, id: string, userId: string | null): Promise<RepostState> {
  const [reposts, mine] = await Promise.all([
    tx.repost.count({ where: { kind, targetId: id } }),
    userId ? tx.repost.findUnique({ where: { kind_targetId_userId: { kind, targetId: id, userId } }, select: { id: true } }).then((r) => !!r) : Promise.resolve(false),
  ]);
  return { reposts, mine };
}

/** Repost, or take the repost back. The owner hears about a new repost once. */
export async function setReposted(userId: string, kind: RepostKind, id: string, on: boolean): Promise<RepostState> {
  await limited(`repost:${userId}`, 120);
  return system(async (tx) => {
    if (!on) {
      await tx.repost.deleteMany({ where: { kind, targetId: id, userId } });
      return stateIn(tx, kind, id, userId);
    }
    const t = await target(tx, kind, id);
    if (await isOwn(tx, userId, t)) throw new Error(kind === "REEL" ? "This reel is yours, so it is already in front of your followers. Use Share to send it out." : "This property is yours, so you cannot repost it. Use Share to send it out.");
    const had = await tx.repost.findUnique({ where: { kind_targetId_userId: { kind, targetId: id, userId } }, select: { id: true } });
    if (!had) {
      await tx.repost.create({ data: { kind, targetId: id, userId } });
      // Taking a repost back and reposting again does not tell anyone a second time.
      const firstTime = (await tx.repostNotice.createMany({ data: [{ kind, targetId: id, userId }], skipDuplicates: true })).count === 1;
      if (t.ownerId && t.ownerId !== userId) {
        const who = await tx.user.findUnique({ where: { id: userId }, select: { name: true } });
        const title = `${who?.name || "Someone"} reposted ${kind === "REEL" ? "your reel" : "your property"}`, nk = kind === "REEL" ? "reel" : "listing.repost";
        if (firstTime) await notify(tx, t.ownerId, { kind: nk, email: false, title, body: t.title, link: t.link });
      }
      // A reposted property reaches the reposter's followers as a notice (reels reach them in the reels "Following" tab).
      if (kind === "LISTING" && firstTime) {
        const [agent, fans] = await Promise.all([
          tx.agentProfile.findFirst({ where: { userId, listed: true }, select: { displayName: true } }),
          tx.follow.findMany({ where: { targetKind: "AGENT", targetId: userId }, orderBy: { createdAt: "asc" }, take: MAX_ALERT_RECIPIENTS, select: { followerId: true } }),
        ]);
        const title = agent ? `${agent.displayName} reposted a property` : "";
        const ids = fans.map((f) => f.followerId).filter((x) => x !== userId && x !== t.ownerId);
        if (agent) for (const fid of ids) await notify(tx, fid, { kind: "listing.repost.follow", email: false, title, body: t.title, link: t.link });
      }
    }
    return stateIn(tx, kind, id, userId);
  });
}

export async function repostState(kind: RepostKind, id: string, userId: string | null): Promise<RepostState> {
  return userId ? withUser(userId, (tx) => stateIn(tx, kind, id, userId)) : withPublic((tx) => stateIn(tx, kind, id, null));
}

/** Counts for many items at once, with whether the viewer reposted each. */
export async function repostStates(kind: RepostKind, ids: string[], userId: string | null): Promise<Map<string, RepostState>> {
  const out = new Map<string, RepostState>();
  if (!ids.length) return out;
  const [counts, mine] = await Promise.all([
    withPublic((tx) => tx.repost.groupBy({ by: ["targetId"], where: { kind, targetId: { in: ids } }, _count: { _all: true } })),
    userId ? withUser(userId, (tx) => tx.repost.findMany({ where: { kind, targetId: { in: ids }, userId }, select: { targetId: true } })) : Promise.resolve([]),
  ]);
  for (const id of ids) out.set(id, { reposts: counts.find((c) => c.targetId === id)?._count._all ?? 0, mine: mine.some((m) => m.targetId === id) });
  return out;
}

/** Reels reposted by the given people (the ones a viewer follows), newest first, with who reposted each. */
export async function reelsRepostedBy(userIds: string[], since: Date): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!userIds.length) return out;
  const rows = await withPublic((tx) => tx.repost.findMany({ where: { kind: "REEL", userId: { in: userIds }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 300, select: { targetId: true, userId: true } }));
  for (const r of rows) if (!out.has(r.targetId)) out.set(r.targetId, r.userId);
  return out;
}

/** What one person reposted (still available), newest first: for their profile and "Reposted by you". */
export async function repostsBy(userId: string, take = 40) {
  return withPublic(async (tx) => {
    const rows = await tx.repost.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take, select: { kind: true, targetId: true, createdAt: true } });
    const lIds = rows.filter((r) => r.kind === "LISTING").map((r) => r.targetId), rIds = rows.filter((r) => r.kind === "REEL").map((r) => r.targetId);
    const [listings, reels] = await Promise.all([
      lIds.length ? tx.listing.findMany({ where: { id: { in: lIds }, status: "PUBLISHED" }, select: { id: true, publicRef: true, title: true, city: true } }) : [],
      rIds.length ? tx.reel.findMany({ where: { id: { in: rIds }, status: "PUBLISHED" }, select: { id: true, caption: true, city: true } }) : [],
    ]);
    type Item = { kind: RepostKind; id: string; href: string; title: string; place: string; at: Date };
    return rows.flatMap((r): Item[] => {
      if (r.kind === "LISTING") { const l = listings.find((x) => x.id === r.targetId); return l ? [{ kind: "LISTING", id: l.id, href: `/properties/${l.publicRef}`, title: l.title, place: l.city, at: r.createdAt }] : []; }
      const v = reels.find((x) => x.id === r.targetId);
      return v ? [{ kind: "REEL", id: v.id, href: `/reels/${v.id}`, title: v.caption.slice(0, 80) || "Property reel", place: v.city, at: r.createdAt }] : [];
    });
  });
}

/** The repost button's state for one item, or null when the viewer may not repost it (it is theirs, or not public). */
export async function repostButtonFor(kind: RepostKind, id: string, userId: string | null): Promise<RepostState | null> {
  if (!userId) return repostState(kind, id, null);
  return system(async (tx) => {
    const t = await target(tx, kind, id).catch(() => null);
    if (!t || (await isOwn(tx, userId, t))) return null;
    return stateIn(tx, kind, id, userId);
  });
}
