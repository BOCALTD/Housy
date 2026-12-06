import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma, withPublic, withUser, type Tx } from "../db";
import type { Prisma } from "@/generated/prisma/client";
import { logActivity } from "../audit";
import { rateLimit } from "../ratelimit";
import {
  REEL_MAX_BYTES, REEL_STORED_MAX, REEL_TYPES, FEED_WINDOW_DAYS, REPORTS_TO_HIDE_COMMENT, REPORTS_TO_HIDE_REEL, countedEngagement, isLikeMilestone, rankFeed, sniffVideo,
  type Engagement, type FeedReel, type Viewer,
} from "../social-rules";
import { notify } from "./notifications";
import { system } from "./rewards";
import { shortName } from "./reviews";
import { reelTaste } from "./signals";
import { placeOriginal, readUploadFile, serveReel, takeUpload } from "./reel-media";
import { cleanChoice, type MusicChoice } from "../music-rules";
import { comparableNaira } from "../match-rules";
import { avatarsFor } from "./avatars";
import { reelsRepostedBy, repostStates } from "./reposts";
import { buildThreads, threadRoot, withMention, type CommentTyper, type ThreadComment } from "../comment-rules";

// Reels: short property videos by listed agents. Every reel is checked by the platform before it is public. People can like, save,
// share, comment and report. Reach is organic: it comes from other people's engagement and never from a plan or a promotion.

export const FEED_PAGE = 6;
export const COMMENT_PAGE = 10;
export type Tab = "foryou" | "following" | "trending";

async function adminOnly(id: string) {
  const u = await prisma.user.findUnique({ where: { id }, select: { isPlatformAdmin: true } });
  if (!u?.isPlatformAdmin) throw new Error("Only the platform administrator can do that");
}

// ---------- Posting ----------

const postSchema = z.object({
  caption: z.string().trim().max(300, "Keep the caption to 300 characters").default(""),
  city: z.string().trim().max(80).default(""),
  listingId: z.string().trim().optional(),
});

/**
 * Post a reel for checking, or keep it as a draft only its author can see until they send it. The clip comes either as bytes (a
 * small clip in the form) or as an upload sent in pieces. It is kept at once and prepared in the background (see reel-media).
 */
export async function uploadReel(userId: string, input: z.input<typeof postSchema>, file: { type: string; bytes: Uint8Array } | { uploadId: string }, opts: { draft?: boolean; music?: { trackId?: string; start?: string; musicVolume?: string; originalVolume?: string } } = {}) {
  const d = postSchema.parse(input);
  // A song from the platform's licensed library, laid under the clip when it is prepared; otherwise played alongside.
  let choice: MusicChoice | null = null;
  if (opts.music?.trackId) {
    const track = await withPublic((tx) => tx.musicTrack.findFirst({ where: { id: opts.music!.trackId, active: true }, select: { id: true, durationSec: true } }));
    if (!track) throw new Error("That track is no longer in the music library. Choose another.");
    choice = cleanChoice(opts.music, track.durationSec);
  }
  let clip: { type: string; bytes: Uint8Array }, discard: (() => Promise<void>) | null = null, release: (() => Promise<void>) | null = null;
  if ("uploadId" in file) {
    const up = await takeUpload(userId, file.uploadId);
    clip = { type: up.type, bytes: await readUploadFile(up.path) };
    discard = up.discard; release = up.release;
  } else {
    if (!(REEL_TYPES as readonly string[]).includes(file.type)) throw new Error("Upload an MP4 or WebM video");
    if (file.bytes.byteLength === 0) throw new Error("The video is empty");
    if (file.bytes.byteLength > REEL_MAX_BYTES) throw new Error("Videos must be 4 MB or smaller here. Choose the video again to send it in pieces.");
    clip = file;
  }
  if (!sniffVideo(clip.type, clip.bytes)) throw new Error("The file contents do not match its type");
  if (clip.bytes.byteLength > REEL_STORED_MAX) throw new Error("That video is too large");
  const reelId = randomUUID();
  let placed: Awaited<ReturnType<typeof placeOriginal>> | null = null;
  try {
    placed = await placeOriginal(reelId, clip.type, clip.bytes);
    const where = placed;
    return await system(async (tx) => {
      const profile = await tx.agentProfile.findFirst({ where: { userId, listed: true }, orderBy: { createdAt: "asc" } });
      if (!profile) throw new Error("Only a listed agent can post reels. Add your agent profile first and tick the box to list it.");
      let listingId: string | null = null, city = d.city;
      if (d.listingId) {
        const l = await tx.listing.findFirst({ where: { id: d.listingId, companyId: profile.companyId, status: "PUBLISHED" } });
        if (!l) throw new Error("Choose one of your company's published properties");
        listingId = l.id; city = city || l.city;
      }
      const since = new Date(Date.now() - 864e5);
      if ((await tx.reel.count({ where: { authorId: userId, createdAt: { gte: since } } })) >= 5) throw new Error("You have posted five reels today. Please come back tomorrow.");
      if (!opts.draft && (await tx.reel.count({ where: { authorId: userId, status: "PENDING" } })) >= 3) throw new Error("You already have three reels waiting for review. Save this one as a draft for now.");
      if (opts.draft && (await tx.reel.count({ where: { authorId: userId, status: "DRAFT" } })) >= 10) throw new Error("You have ten drafts. Send or delete some first.");
      const reel = await tx.reel.create({ data: {
        id: reelId, storage: where.storage, mediaKey: where.mediaKey,
        authorId: userId, companyId: profile.companyId, listingId, caption: d.caption, city, mimeType: clip.type, sizeBytes: clip.bytes.byteLength, status: opts.draft ? "DRAFT" : "PENDING",
        processing: "queued",
        ...(choice ? { musicTrackId: choice.trackId, musicStartSec: choice.startSec, musicVolume: choice.musicVolume, originalVolume: choice.originalVolume, musicMixed: false, musicPending: true } : {}),
      } });
      if (where.storage === "db") await tx.reelMedia.create({ data: { reelId: reel.id, bytes: Buffer.from(clip.bytes) } });
      if (choice) await tx.musicTrack.update({ where: { id: choice.trackId }, data: { uses: { increment: 1 } } });
      await logActivity(tx, { companyId: profile.companyId, actorId: userId, entityType: "reel", entityId: reel.id, action: "reel.posted", detail: { listingId, bytes: clip.bytes.byteLength, storage: where.storage } });
      return reel;
    });
  } catch (e) {
    if (placed) await placed.undo();
    if (release) { await release().catch(() => {}); discard = null; }
    throw e;
  } finally { if (discard) await discard().catch(() => {}); }
}

/** Send a draft for checking, with its caption as it now reads. */
export async function sendDraft(userId: string, reelId: string, caption?: string) {
  const text = caption === undefined ? undefined : postSchema.shape.caption.parse(caption);
  return system(async (tx) => {
    const r = await tx.reel.findFirst({ where: { id: reelId, authorId: userId } });
    if (!r || r.status !== "DRAFT") throw new Error("That draft was not found");
    if ((await tx.reel.count({ where: { authorId: userId, status: "PENDING" } })) >= 3) throw new Error("You already have three reels waiting for review. Send this one when one of them is checked.");
    await tx.reel.update({ where: { id: r.id }, data: { status: "PENDING", ...(text !== undefined ? { caption: text } : {}) } });
    await logActivity(tx, { companyId: r.companyId, actorId: userId, entityType: "reel", entityId: r.id, action: "reel.posted", detail: { fromDraft: true } });
  });
}

export async function withdrawReel(userId: string, reelId: string) {
  await system(async (tx) => {
    const r = await tx.reel.findFirst({ where: { id: reelId, authorId: userId } });
    if (!r) throw new Error("Reel not found");
    if (r.status === "REMOVED") throw new Error("This reel is already removed");
    await tx.reel.update({ where: { id: r.id }, data: { status: "REMOVED", reviewNote: r.status === "PUBLISHED" || r.status === "PENDING" ? "Withdrawn by the author" : r.reviewNote } });
    await logActivity(tx, { companyId: r.companyId, actorId: userId, entityType: "reel", entityId: r.id, action: "reel.withdrawn", detail: {} });
  });
}

// ---------- Platform check ----------

export async function moderateReel(adminId: string, reelId: string, action: "publish" | "hide" | "remove", note: string) {
  await adminOnly(adminId);
  const why = note.trim();
  if (action !== "publish" && why.length < 3) throw new Error("Say why, so the agent knows what to change");
  const told = await system(async (tx) => {
    const r = await tx.reel.findUnique({ where: { id: reelId } });
    if (!r) throw new Error("Reel not found");
    if (r.status === "REMOVED" && action !== "remove") throw new Error("A removed reel cannot be restored");
    const first = action === "publish" && !r.publishedAt;
    await tx.reel.update({
      where: { id: r.id },
      data: action === "publish"
        ? { status: "PUBLISHED", reviewNote: why, reviewedById: adminId, publishedAt: r.publishedAt ?? new Date() }
        : { status: action === "hide" ? "HIDDEN" : "REMOVED", reviewNote: why, reviewedById: adminId },
    });
    await notify(tx, r.authorId, action === "publish"
      ? { kind: "reel", title: "Your reel is live", body: r.caption.slice(0, 120), link: `/reels/${r.id}` }
      : { kind: "reel", title: action === "hide" ? "Your reel was hidden" : "Your reel was removed", body: why, link: "/reels/mine" });
    await logActivity(tx, { companyId: r.companyId, actorId: adminId, entityType: "reel", entityId: r.id, action: `reel.${action}`, detail: { note: why } });
    if (!first) return 0;
    // Tell the people who follow this agent or their company, once, when the reel first goes live.
    const profile = await tx.agentProfile.findFirst({ where: { userId: r.authorId }, select: { displayName: true } });
    const follows = await tx.follow.findMany({ where: { OR: [{ targetKind: "AGENT", targetId: r.authorId }, { targetKind: "COMPANY", targetId: r.companyId }] }, select: { followerId: true }, take: 500 });
    for (const id of [...new Set(follows.map((f) => f.followerId))].filter((id) => id !== r.authorId)) await notify(tx, id, { kind: "reel", title: `New reel from ${profile?.displayName ?? "an agent you follow"}`, body: r.caption.slice(0, 120), link: `/reels/${r.id}` });
    return follows.length;
  });
  return told;
}

export async function reelQueue(adminId: string) {
  await adminOnly(adminId);
  return system(async (tx) => {
    const pending = await tx.reel.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 50 });
    const reports = await tx.socialReport.findMany({ where: { status: "OPEN" }, orderBy: { createdAt: "asc" }, take: 200 });
    const groups = new Map<string, { kind: string; targetId: string; reelId: string; reasons: string[]; count: number }>();
    for (const r of reports) {
      const k = `${r.targetKind}:${r.targetId}`;
      const g = groups.get(k) ?? { kind: r.targetKind, targetId: r.targetId, reelId: r.reelId, reasons: [], count: 0 };
      g.count++; g.reasons.push(r.reason); groups.set(k, g);
    }
    const reelIds = [...new Set([...pending.map((p) => p.id), ...[...groups.values()].map((g) => g.reelId)])];
    const reels = await tx.reel.findMany({ where: { id: { in: reelIds } } });
    const comments = await tx.reelComment.findMany({ where: { id: { in: [...groups.values()].filter((g) => g.kind === "COMMENT").map((g) => g.targetId) } } });
    const authors = await tx.agentProfile.findMany({ where: { userId: { in: reels.map((r) => r.authorId) } }, select: { userId: true, displayName: true } });
    const name = (id: string) => authors.find((a) => a.userId === id)?.displayName ?? "Agent";
    return {
      pending: pending.map((r) => ({ ...r, authorName: name(r.authorId) })),
      reports: [...groups.values()].map((g) => { const reel = reels.find((r) => r.id === g.reelId); return { ...g, reelStatus: reel?.status ?? "REMOVED", authorName: reel ? name(reel.authorId) : "Agent", caption: g.kind === "COMMENT" ? comments.find((c) => c.id === g.targetId)?.body ?? "" : reel?.caption ?? "" }; }),
    };
  });
}

/** Decide every open report on one reel or comment together. */
export async function decideReports(adminId: string, kind: "REEL" | "COMMENT", targetId: string, decision: "uphold" | "dismiss", note: string) {
  await adminOnly(adminId);
  const why = note.trim();
  if (why.length < 3) throw new Error("Give a short reason");
  await system(async (tx) => {
    const open = await tx.socialReport.findMany({ where: { targetKind: kind, targetId, status: "OPEN" } });
    if (!open.length) throw new Error("There is nothing open to decide");
    const stamp = { status: decision === "uphold" ? ("ACTIONED" as const) : ("DISMISSED" as const), decidedById: adminId, decidedAt: new Date() };
    await tx.socialReport.updateMany({ where: { id: { in: open.map((o) => o.id) } }, data: stamp });
    if (kind === "REEL") {
      const r = await tx.reel.findUnique({ where: { id: targetId } });
      if (r && r.status !== "REMOVED") {
        const status = decision === "uphold" ? "REMOVED" : r.publishedAt ? "PUBLISHED" : "PENDING";
        await tx.reel.update({ where: { id: r.id }, data: { status, reviewNote: why, reviewedById: adminId } });
        if (decision === "uphold") await notify(tx, r.authorId, { kind: "reel", title: "Your reel was removed after a report", body: why, link: "/reels/mine" });
      }
    } else {
      const c = await tx.reelComment.findUnique({ where: { id: targetId } });
      if (c) {
        await tx.reelComment.update({ where: { id: c.id }, data: { status: decision === "uphold" ? "HIDDEN" : "VISIBLE" } });
        // Replies live under their comment: they are hidden and shown again with it.
        await tx.reelComment.updateMany({ where: { parentId: c.id }, data: { status: decision === "uphold" ? "HIDDEN" : "VISIBLE" } });
        if (decision === "uphold") await notify(tx, c.userId, { kind: "reel", title: "Your comment was removed", body: why });
      }
    }
    await logActivity(tx, { companyId: null, actorId: adminId, entityType: "social_report", entityId: targetId, action: `social.reports_${decision}`, detail: { kind, note: why } });
  });
}

// ---------- Reading ----------

export interface ReelCard {
  id: string; caption: string; city: string; publishedAt: Date | null; status: string; sizeBytes: number; mimeType: string;
  authorId: string; authorName: string; companyName: string; listingRef: string | null; listingTitle: string | null;
  /** The author's profile photo, when they have one. */
  authorAvatar: string | null;
  likes: number; comments: number; shares: number; liked: boolean; saved: boolean; why: string[]; mine: boolean;
  /** Reposts to followers on Housy, and whether the viewer reposted it. */
  reposts: number; reposted: boolean;
  /** The viewer follows the author. */
  following: boolean;
  /** The song under the reel. When it is not mixed into the clip, the player plays it from startSec at these volumes. */
  music: { trackId: string; title: string; artist: string; licence: string; credit: boolean; mixed: boolean; startSec: number; volume: number; originalVolume: number } | null;
  /** The still picture shown before the clip plays (once prepared), and whether the clip is still being prepared. */
  poster: string | null;
  preparing: boolean;
}

type ReelRow = { id: string; authorId: string; listingId: string | null; caption: string; city: string; publishedAt: Date | null; status: string; sizeBytes: number; mimeType: string; musicTrackId?: string | null; musicStartSec?: number; musicVolume?: number; originalVolume?: number; musicMixed?: boolean; posterKey?: string; processing?: string };
async function cards(reels: ReelRow[], viewerId: string | null, whyBy = new Map<string, string[]>()): Promise<ReelCard[]> {
  if (!reels.length) return [];
  const ids = reels.map((r) => r.id);
  const [likes, comments, shares, mine, authors, listings] = await Promise.all([
    withPublic((tx) => tx.reelLike.groupBy({ by: ["reelId"], where: { reelId: { in: ids } }, _count: true })),
    // The count on a reel is its comments; replies are counted under each comment.
    withPublic((tx) => tx.reelComment.groupBy({ by: ["reelId"], where: { reelId: { in: ids }, status: "VISIBLE", parentId: null }, _count: true })),
    withPublic((tx) => tx.reelShare.groupBy({ by: ["reelId"], where: { reelId: { in: ids } }, _count: true })),
    viewerId ? withUser(viewerId, async (tx) => ({
      likes: await tx.reelLike.findMany({ where: { userId: viewerId, reelId: { in: ids } }, select: { reelId: true } }),
      saves: await tx.reelSave.findMany({ where: { userId: viewerId, reelId: { in: ids } }, select: { reelId: true } }),
      follows: await tx.follow.findMany({ where: { followerId: viewerId, targetKind: "AGENT", targetId: { in: [...new Set(reels.map((r) => r.authorId))] } }, select: { targetId: true } }),
    })) : Promise.resolve({ likes: [], saves: [], follows: [] as { targetId: string }[] }),
    withPublic((tx) => tx.agentProfile.findMany({ where: { userId: { in: [...new Set(reels.map((r) => r.authorId))] }, listed: true }, select: { userId: true, displayName: true, companyName: true } })),
    withPublic((tx) => tx.listing.findMany({ where: { id: { in: reels.map((r) => r.listingId).filter((x): x is string => !!x) }, status: "PUBLISHED" }, select: { id: true, publicRef: true, title: true } })),
  ]);
  const trackIds = [...new Set(reels.map((r) => r.musicTrackId).filter((x): x is string => !!x))];
  const tracks = trackIds.length ? await withPublic((tx) => tx.musicTrack.findMany({ where: { id: { in: trackIds } }, select: { id: true, title: true, artist: true, licenceName: true, creditRequired: true } })) : [];
  const pics = await avatarsFor(reels.map((r) => r.authorId)).catch(() => new Map<string, string>());
  const reposts = await repostStates("REEL", ids, viewerId).catch(() => new Map<string, { reposts: number; mine: boolean }>());
  const n = (rows: { reelId: string; _count: number }[], id: string) => rows.find((r) => r.reelId === id)?._count ?? 0;
  return reels.map((r) => {
    const a = authors.find((x) => x.userId === r.authorId), l = listings.find((x) => x.id === r.listingId);
    return {
      id: r.id, caption: r.caption, city: r.city, publishedAt: r.publishedAt, status: r.status, sizeBytes: r.sizeBytes, mimeType: r.mimeType,
      authorId: r.authorId, authorName: a?.displayName ?? "Agent", companyName: a?.companyName ?? "", listingRef: l?.publicRef ?? null, listingTitle: l?.title ?? null,
      authorAvatar: pics.get(r.authorId) ?? null,
      likes: n(likes, r.id), comments: n(comments, r.id), shares: n(shares, r.id), liked: mine.likes.some((x) => x.reelId === r.id), saved: mine.saves.some((x) => x.reelId === r.id),
      reposts: reposts.get(r.id)?.reposts ?? 0, reposted: reposts.get(r.id)?.mine ?? false,
      why: whyBy.get(r.id) ?? [], mine: r.authorId === viewerId, following: mine.follows.some((f) => f.targetId === r.authorId),
      poster: r.posterKey ? `/reels/${r.id}/poster?v=${encodeURIComponent((r.posterKey.split("/").pop() ?? "1").slice(0, 40))}` : null,
      preparing: r.processing === "queued" || r.processing === "processing",
      music: (() => {
        const t = tracks.find((x) => x.id === r.musicTrackId);
        return t ? { trackId: t.id, title: t.title, artist: t.artist, licence: t.licenceName, credit: t.creditRequired, mixed: !!r.musicMixed, startSec: r.musicStartSec ?? 0, volume: r.musicVolume ?? 80, originalVolume: r.originalVolume ?? 40 } : null;
      })(),
    };
  });
}

async function viewerProfile(userId: string): Promise<Viewer & { any: boolean }> {
  const mine = await withUser(userId, async (tx) => ({
    follows: await tx.follow.findMany({ where: { followerId: userId }, select: { targetKind: true, targetId: true } }),
    liked: await tx.reelLike.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 30, select: { reelId: true } }),
    saved: await tx.reelSave.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 30, select: { reelId: true } }),
  }));
  const followedAuthors = new Set(mine.follows.filter((f) => f.targetKind === "AGENT").map((f) => f.targetId));
  const followedCompanies = new Set(mine.follows.filter((f) => f.targetKind !== "AGENT").map((f) => f.targetId));
  const touched = [...new Set([...mine.liked, ...mine.saved].map((x) => x.reelId))];
  const cities = new Set<string>();
  if (touched.length) for (const r of await withPublic((tx) => tx.reel.findMany({ where: { id: { in: touched }, status: "PUBLISHED" }, select: { city: true } }))) if (r.city) cities.add(r.city.toLowerCase());
  // What this person watches, likes and looks at elsewhere on the platform (their own signals) also shapes their reels.
  const t = await reelTaste(userId).catch(() => null);
  const watchedAuthors = new Set<string>();
  if (t) { for (const c of t.cities) if (c) cities.add(c); for (const a of t.authors) if (a && a !== userId && !followedAuthors.has(a)) watchedAuthors.add(a); }
  return { followedAuthors, followedCompanies, cities, watchedAuthors, any: followedAuthors.size + followedCompanies.size + cities.size + watchedAuthors.size > 0 };
}

/** What is engaging people, from the recorded engagement only. */
async function candidates(now: Date) {
  const since = new Date(now.getTime() - FEED_WINDOW_DAYS * 864e5);
  const reels = await withPublic((tx) => tx.reel.findMany({ where: { status: "PUBLISHED", publishedAt: { gte: since, lte: now } }, orderBy: { publishedAt: "desc" }, take: 300 }));
  const ids = reels.map((r) => r.id);
  // Saves are private, so they are not part of public reach; they only shape one person's own suggestions.
  const [likes, shares, comments] = await Promise.all([
    withPublic((tx) => tx.reelLike.findMany({ where: { reelId: { in: ids } } })),
    // A repost to followers counts like a share.
    withPublic(async (tx) => [...await tx.reelShare.findMany({ where: { reelId: { in: ids } } }), ...(await tx.repost.findMany({ where: { kind: "REEL", targetId: { in: ids } } })).map((x) => ({ reelId: x.targetId, userId: x.userId, createdAt: x.createdAt }))]),
    withPublic((tx) => tx.reelComment.findMany({ where: { reelId: { in: ids }, status: "VISIBLE" } })),
  ]);
  const userIds = [...new Set([...likes, ...shares, ...comments].map((x) => x.userId))];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, createdAt: true } })).map((u) => [u.id, u.createdAt]));
  const feed: FeedReel[] = reels.map((r) => {
    const e: Engagement[] = [
      ...likes.filter((x) => x.reelId === r.id).map((x) => ({ kind: "like" as const, userId: x.userId, at: x.createdAt })),
      ...shares.filter((x) => x.reelId === r.id).map((x) => ({ kind: "share" as const, userId: x.userId, at: x.createdAt })),
      ...comments.filter((x) => x.reelId === r.id).map((x) => ({ kind: "comment" as const, userId: x.userId, at: x.createdAt })),
    ].map((x) => ({ ...x, userCreatedAt: users.get(x.userId) ?? x.at }));
    return { id: r.id, authorId: r.authorId, companyId: r.companyId, city: r.city, publishedAt: r.publishedAt!, engagement: countedEngagement(r.authorId, e).score };
  });
  return { reels, feed };
}

/** What a person narrows the reels to: a place, rent or buy, and a budget (a sale price, or a year's rent). */
export type ReelFilter = { city?: string; purpose?: "SALE" | "RENT"; maxNaira?: number };
export const hasReelFilter = (f?: ReelFilter | null) => !!f && (!!f.city || !!f.purpose || (f.maxNaira ?? 0) > 0);

/** Keep reels whose property fits the filter. A reel with no property attached only passes a place-only filter. */
async function applyReelFilter(reels: { id: string; listingId: string | null; city: string }[], f: ReelFilter) {
  const ids = [...new Set(reels.map((r) => r.listingId).filter((x): x is string => !!x))];
  const listings = ids.length ? await withPublic((tx) => tx.listing.findMany({ where: { id: { in: ids }, status: "PUBLISHED" }, select: { id: true, city: true, state: true, purpose: true, pricePeriod: true, priceKobo: true, currency: true } })) : [];
  const byId = new Map(listings.map((l) => [l.id, l]));
  const place = (f.city ?? "").trim().toLowerCase();
  return new Set(reels.filter((r) => {
    const l = r.listingId ? byId.get(r.listingId) : undefined;
    if (place && ![r.city, l?.city ?? "", l?.state ?? ""].some((x) => x.toLowerCase().includes(place))) return false;
    if (f.purpose && l?.purpose !== f.purpose) return false;
    if ((f.maxNaira ?? 0) > 0) {
      if (!l) return false;
      const n = comparableNaira({ purpose: l.purpose, pricePeriod: l.pricePeriod, priceKobo: l.priceKobo });
      if (n === null || n > f.maxNaira!) return false;
    }
    return true;
  }).map((r) => r.id));
}

export async function discover(o: { viewerId?: string | null; tab?: Tab; page?: number; now?: Date; filter?: ReelFilter | null } = {}) {
  const now = o.now ?? new Date();
  const tab: Tab = o.tab ?? (o.viewerId ? "foryou" : "trending");
  const { reels, feed } = await candidates(now);
  const viewer = o.viewerId ? await viewerProfile(o.viewerId) : null;
  let pool = feed;
  if (hasReelFilter(o.filter)) { const keep = await applyReelFilter(reels, o.filter!); pool = pool.filter((r) => keep.has(r.id)); }
  // "Following" also has reels that the people you follow reposted, marked with who reposted them.
  const repostedBy = tab === "following" && viewer ? await reelsRepostedBy([...viewer.followedAuthors], new Date(now.getTime() - FEED_WINDOW_DAYS * 864e5)).catch(() => new Map<string, string>()) : new Map<string, string>();
  if (tab === "following") pool = pool.filter((r) => viewer?.followedAuthors.has(r.authorId) || viewer?.followedCompanies.has(r.companyId) || (repostedBy.has(r.id) && r.authorId !== o.viewerId));
  // Suggestions ("For you", "Popular") never offer someone their own reels or their own company's: those are under "Mine".
  if (o.viewerId && (tab === "foryou" || tab === "trending")) {
    const own = new Set((await withUser(o.viewerId, (tx) => tx.membership.findMany({ where: { userId: o.viewerId!, status: "ACTIVE" }, select: { companyId: true } }))).map((m) => m.companyId));
    pool = pool.filter((r) => r.authorId !== o.viewerId && !own.has(r.companyId));
  }
  const ranked = rankFeed(pool, now, tab === "trending" ? null : viewer);
  const page = Math.max(0, o.page ?? 0);
  const slice = ranked.slice(page * FEED_PAGE, page * FEED_PAGE + FEED_PAGE);
  const reposterIds = [...new Set(slice.map((x) => repostedBy.get(x.id)).filter((x): x is string => !!x))];
  const reposters = reposterIds.length ? new Map((await withPublic((tx) => tx.agentProfile.findMany({ where: { userId: { in: reposterIds }, listed: true }, select: { userId: true, displayName: true } }))).map((a) => [a.userId, a.displayName])) : new Map<string, string>();
  const whyOf = (x: { id: string; why: string[] }) => { const by = repostedBy.get(x.id); return by && reposters.get(by) ? [`Reposted by ${reposters.get(by)}`, ...x.why] : x.why; };
  const rows = await cards(slice.map((s) => reels.find((r) => r.id === s.id)!), o.viewerId ?? null, new Map(slice.map((s) => [s.id, whyOf(s)])));
  return { tab, page, total: ranked.length, pages: Math.max(1, Math.ceil(ranked.length / FEED_PAGE)), rows, ranked };
}

export async function getReel(id: string, viewerId: string | null) {
  const r = viewerId ? await withUser(viewerId, (tx) => tx.reel.findUnique({ where: { id } })) : await withPublic((tx) => tx.reel.findUnique({ where: { id } }));
  if (!r) return null;
  return (await cards([r], viewerId))[0];
}

export async function myReels(userId: string) {
  const rows = await withUser(userId, (tx) => tx.reel.findMany({ where: { authorId: userId }, orderBy: { createdAt: "desc" }, take: 100 }));
  const c = await cards(rows, userId);
  return rows.map((r) => ({ ...c.find((x) => x.id === r.id)!, reviewNote: r.reviewNote, createdAt: r.createdAt }));
}

export async function mySaved(userId: string, page = 0) {
  const saves = await withUser(userId, (tx) => tx.reelSave.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 200 }));
  const reels = await withPublic((tx) => tx.reel.findMany({ where: { id: { in: saves.map((s) => s.reelId) }, status: "PUBLISHED" } }));
  const ordered = saves.map((s) => reels.find((r) => r.id === s.reelId)).filter((r): r is NonNullable<typeof r> => !!r);
  const p = Math.max(0, page);
  return { page: p, total: ordered.length, pages: Math.max(1, Math.ceil(ordered.length / FEED_PAGE)), rows: await cards(ordered.slice(p * FEED_PAGE, p * FEED_PAGE + FEED_PAGE), userId) };
}

export async function reelsByAuthor(authorId: string, limit = 6) {
  const rows = await withPublic((tx) => tx.reel.findMany({ where: { authorId, status: "PUBLISHED" }, orderBy: { publishedAt: "desc" }, take: limit }));
  return cards(rows, null);
}

/**
 * One page of a reel's comments as threads: newest comments first, each with its replies (oldest first), likes, and
 * whether the viewer liked or wrote it. The count in the heading includes replies.
 */
export async function commentsFor(reelId: string, page = 0, viewerId: string | null = null) {
  const top = { reelId, status: "VISIBLE" as const, parentId: null };
  const [topCount, tops] = await Promise.all([
    withPublic((tx) => tx.reelComment.count({ where: top })),
    withPublic((tx) => tx.reelComment.findMany({ where: top, orderBy: { createdAt: "desc" }, skip: Math.max(0, page) * COMMENT_PAGE, take: COMMENT_PAGE })),
  ]);
  const replies = tops.length ? await withPublic((tx) => tx.reelComment.findMany({ where: { reelId, status: "VISIBLE", parentId: { in: tops.map((t) => t.id) } }, orderBy: { createdAt: "asc" }, take: 500 })) : [];
  const ids = [...tops, ...replies].map((c) => c.id);
  const [counts, mine] = await Promise.all([
    ids.length ? withPublic((tx) => tx.reelCommentLike.groupBy({ by: ["commentId"], where: { commentId: { in: ids } }, _count: true })) : Promise.resolve([]),
    viewerId && ids.length ? withPublic((tx) => tx.reelCommentLike.findMany({ where: { commentId: { in: ids }, userId: viewerId }, select: { commentId: true } })) : Promise.resolve([]),
  ]);
  const pics = await avatarsFor([...tops, ...replies].map((c) => c.userId)).catch(() => new Map<string, string>());
  const rows: ThreadComment[] = buildThreads([...tops, ...replies].map((c) => ({ id: c.id, parentId: c.parentId, authorName: c.authorName, authorId: c.userId, body: c.body, createdAt: c.createdAt, avatar: pics.get(c.userId) ?? null, replyToId: c.replyToId, editedAt: c.editedAt })),
    new Map(counts.map((c) => [c.commentId, c._count])), new Set(mine.map((m) => m.commentId)), viewerId);
  return { total: topCount, page, pages: Math.max(1, Math.ceil(topCount / COMMENT_PAGE)), rows };
}

/** The clip or its still picture, in the asked-for range. Anyone can get a published reel; an author can also see their own while it waits. */
export async function reelMedia(id: string, viewerId: string | null, what: "video" | "poster", range: string | null) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const out = async (tx: Tx) => {
    const reel = await tx.reel.findUnique({ where: { id }, select: { id: true, storage: true, mediaKey: true, posterKey: true, mimeType: true } });
    return reel ? serveReel(reel, what, range, tx) : null;
  };
  return viewerId ? withUser(viewerId, out) : withPublic(out);
}

// ---------- Interactions ----------

async function livereel(tx: Tx, id: string) {
  const r = await tx.reel.findUnique({ where: { id } });
  if (!r || r.status !== "PUBLISHED") throw new Error("This reel is not available");
  return r;
}
async function limited(key: string, n: number, hours = 1) {
  if (!(await rateLimit(key, n, hours * 3600_000))) throw new Error("You are doing that very quickly. Please wait a little and try again.");
}

export async function toggleLike(userId: string, reelId: string) {
  await limited(`reel-like:${userId}`, 120);
  return system(async (tx) => {
    const r = await livereel(tx, reelId);
    const had = await tx.reelLike.findUnique({ where: { reelId_userId: { reelId, userId } } });
    if (had) await tx.reelLike.delete({ where: { id: had.id } });
    else {
      await tx.reelLike.create({ data: { reelId, userId } });
      const n = await tx.reelLike.count({ where: { reelId } });
      if (r.authorId !== userId && isLikeMilestone(n)) await notify(tx, r.authorId, { kind: "reel", email: false, title: n === 1 ? "Someone liked your reel" : `Your reel has ${n} likes`, body: r.caption.slice(0, 120), link: `/reels/${r.id}` });
    }
    return { liked: !had, count: await tx.reelLike.count({ where: { reelId } }) };
  });
}

export async function toggleSave(userId: string, reelId: string) {
  await limited(`reel-save:${userId}`, 120);
  return system(async (tx) => {
    await livereel(tx, reelId);
    const had = await tx.reelSave.findUnique({ where: { reelId_userId: { reelId, userId } } });
    if (had) await tx.reelSave.delete({ where: { id: had.id } });
    else await tx.reelSave.create({ data: { reelId, userId } });
    return { saved: !had };
  });
}

/**
 * A share counts once per person, and only when it really happened: the phone's share sheet reported it sent, or someone
 * else opened the person's shared link (see sharedLinkOpened). Opening a network or copying a link is not a share.
 */
export async function recordShare(userId: string, reelId: string) {
  await limited(`reel-share:${userId}`, 60);
  return system(async (tx) => {
    await livereel(tx, reelId);
    await tx.reelShare.upsert({ where: { reelId_userId: { reelId, userId } }, create: { reelId, userId }, update: {} });
    return { count: await tx.reelShare.count({ where: { reelId } }) };
  });
}

/** Someone other than the sharer opened a shared reel link: that counts as the sharer's share (once per sharer). */
export async function sharedLinkOpened(sharerId: string, reelId: string, visitorId: string | null) {
  if (!sharerId || visitorId === sharerId) return null;
  if (!(await rateLimit(`reel-share-open:${sharerId}:${reelId}`, 30, 3600_000))) return null;
  return system(async (tx) => {
    const r = await tx.reel.findUnique({ where: { id: reelId } });
    if (!r || r.status !== "PUBLISHED") return null;
    await tx.reelShare.upsert({ where: { reelId_userId: { reelId, userId: sharerId } }, create: { reelId, userId: sharerId }, update: {} });
    return { count: await tx.reelShare.count({ where: { reelId } }) };
  }).catch(() => null);
}

const commentSchema = z.string().trim().min(1, "Write a comment first").max(500, "Keep comments to 500 characters")
  .refine((v) => !/https?:\/\/|www\./i.test(v), "Links are not allowed in comments");

/** Comment on a reel, or reply to a comment on it (pass the comment being answered). */
export async function addComment(userId: string, reelId: string, body: string, replyTo?: string | null) {
  let text = commentSchema.parse(body);
  await limited(`reel-comment:${userId}`, 20);
  const u = await withUser(userId, (tx) => tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } }));
  return system(async (tx) => {
    const r = await livereel(tx, reelId);
    let parent: { id: string; parentId: string | null; userId: string; authorName: string } | null = null;
    if (replyTo) {
      parent = await tx.reelComment.findFirst({ where: { id: replyTo, reelId, status: "VISIBLE" }, select: { id: true, parentId: true, userId: true, authorName: true } });
      if (!parent) throw new Error("That comment is no longer there");
      text = withMention(text, { authorName: parent.authorName, isReply: !!parent.parentId }).slice(0, 500);
    }
    const parentId = parent ? threadRoot(parent) : null;
    // Saying the same thing again in a thread is fine (a "thank you" to two people); only an accidental double send, the
    // same words to the same place within a minute, is stopped.
    if (await tx.reelComment.findFirst({ where: { reelId, userId, body: text, parentId, replyToId: parent?.id ?? null, createdAt: { gte: new Date(Date.now() - 60_000) } } })) throw new Error("You just posted that. It is already in the thread.");
    const c = await tx.reelComment.create({ data: { reelId, userId, authorName: shortName(u.name), body: text, parentId, replyToId: parent?.id ?? null } });
    await tx.commentTyping.deleteMany({ where: { targetKind: "REEL", targetId: reelId, userId } });
    if (parent && parent.userId !== userId) await notify(tx, parent.userId, { kind: "reel", title: `${shortName(u.name)} replied to your comment`, body: text.slice(0, 120), link: `/reels/${r.id}` });
    else if (!parent && r.authorId !== userId) await notify(tx, r.authorId, { kind: "reel", title: `${shortName(u.name)} commented on your reel`, body: text.slice(0, 120), link: `/reels/${r.id}` });
    return c;
  });
}

/**
 * Edit your own comment or reply. It goes through the same checks as a new one, shows as "edited", and the earlier wording
 * is kept (not shown) so a report can still see what was said.
 */
export async function editComment(userId: string, commentId: string, body: string) {
  let text = commentSchema.parse(body);
  await limited(`reel-comment:${userId}`, 40);
  return system(async (tx) => {
    const c = await tx.reelComment.findUnique({ where: { id: commentId } });
    if (!c || c.userId !== userId) throw new Error("You can only edit your own comments");
    if (c.status !== "VISIBLE") throw new Error("This comment was taken down, so it cannot be edited");
    await livereel(tx, c.reelId);
    if (c.replyToId) {
      const to = await tx.reelComment.findUnique({ where: { id: c.replyToId }, select: { authorName: true, parentId: true } });
      if (to) text = withMention(text, { authorName: to.authorName, isReply: !!to.parentId }).slice(0, 500);
    }
    if (text === c.body) return c;
    const history = [...(Array.isArray(c.editHistory) ? (c.editHistory as unknown[]) : []), { body: c.body, at: (c.editedAt ?? c.createdAt).toISOString() }].slice(-20);
    return tx.reelComment.update({ where: { id: c.id }, data: { body: text, editedAt: new Date(), editHistory: history as Prisma.InputJsonValue } });
  });
}

const TYPING_SECONDS_COMMENTS = 6;

/**
 * While the comments are open: say you are typing (a comment, or a reply to someone), and get who else is typing, comments
 * posted since, and comments edited since. Called every few seconds by the open comments.
 */
export async function commentsLive(userId: string | null, reelId: string, since: Date, typing: { replyToName: string | null } | "stop" | null) {
  const now = new Date();
  if (userId && typing) {
    await system(async (tx) => {
      if (typing === "stop") { await tx.commentTyping.deleteMany({ where: { targetKind: "REEL", targetId: reelId, userId } }); return; }
      const u = await tx.user.findUnique({ where: { id: userId }, select: { name: true } });
      const name = shortName(u?.name ?? "Someone");
      await tx.commentTyping.upsert({
        where: { targetKind_targetId_userId: { targetKind: "REEL", targetId: reelId, userId } },
        create: { targetKind: "REEL", targetId: reelId, userId, name, replyToName: typing.replyToName?.slice(0, 80) ?? null, at: now },
        update: { name, replyToName: typing.replyToName?.slice(0, 80) ?? null, at: now },
      });
    });
  }
  return system(async (tx) => {
    const typers = await tx.commentTyping.findMany({ where: { targetKind: "REEL", targetId: reelId, at: { gt: new Date(now.getTime() - TYPING_SECONDS_COMMENTS * 1000) }, ...(userId ? { userId: { not: userId } } : {}) }, orderBy: { at: "asc" }, take: 5 });
    const fresh = await tx.reelComment.findMany({ where: { reelId, status: "VISIBLE", createdAt: { gt: since } }, orderBy: { createdAt: "asc" }, take: 50 });
    const edited = await tx.reelComment.findMany({ where: { reelId, status: "VISIBLE", editedAt: { gt: since } }, select: { id: true, body: true, editedAt: true }, take: 50 });
    const pics = await avatarsFor(fresh.map((c) => c.userId)).catch(() => new Map<string, string>());
    const rows: ThreadComment[] = fresh.map((c) => ({
      id: c.id, parentId: c.parentId, authorName: c.authorName, body: c.body, createdAt: c.createdAt.toISOString(), avatar: pics.get(c.userId) ?? null,
      replyToId: c.replyToId, editedAt: c.editedAt?.toISOString() ?? null, likes: 0, liked: false, mine: !!userId && c.userId === userId, replies: [],
    }));
    return {
      now: now.toISOString(),
      typing: typers.map((t): CommentTyper => ({ name: t.name, replyTo: t.replyToName })),
      fresh: rows,
      edits: edited.map((e) => ({ id: e.id, body: e.body, editedAt: e.editedAt!.toISOString() })),
    };
  });
}

/** Like a comment, or take the like back. */
export async function toggleCommentLike(userId: string, commentId: string) {
  await limited(`reel-comment-like:${userId}`, 120);
  return system(async (tx) => {
    const c = await tx.reelComment.findFirst({ where: { id: commentId, status: "VISIBLE" } });
    if (!c) throw new Error("That comment is no longer there");
    await livereel(tx, c.reelId);
    const had = await tx.reelCommentLike.findUnique({ where: { commentId_userId: { commentId, userId } } });
    if (had) await tx.reelCommentLike.delete({ where: { id: had.id } });
    else await tx.reelCommentLike.create({ data: { commentId, userId } });
    return { liked: !had, likes: await tx.reelCommentLike.count({ where: { commentId } }) };
  });
}

/** Delete your own comment; its replies and likes go with it. */
export async function deleteComment(userId: string, commentId: string) {
  return system(async (tx) => {
    const c = await tx.reelComment.findUnique({ where: { id: commentId } });
    if (!c || c.userId !== userId) throw new Error("You can only delete your own comments");
    const ids = [c.id, ...(await tx.reelComment.findMany({ where: { parentId: c.id }, select: { id: true } })).map((x) => x.id)];
    await tx.reelCommentLike.deleteMany({ where: { commentId: { in: ids } } });
    await tx.reelComment.deleteMany({ where: { id: { in: ids } } });
    return { deleted: ids.length };
  });
}

export async function reportTarget(userId: string, kind: "REEL" | "COMMENT", targetId: string, reason: string) {
  const why = z.string().trim().min(3, "Say briefly what is wrong").max(300).parse(reason);
  await limited(`reel-report:${userId}`, 20, 24);
  await system(async (tx) => {
    let reelId = targetId, owner: string;
    if (kind === "REEL") { const r = await livereel(tx, targetId); owner = r.authorId; }
    else {
      const c = await tx.reelComment.findUnique({ where: { id: targetId } });
      if (!c || c.status !== "VISIBLE") throw new Error("That comment is not available");
      await livereel(tx, c.reelId); reelId = c.reelId; owner = c.userId;
    }
    if (owner === userId) throw new Error("You cannot report your own post");
    if (await tx.socialReport.findUnique({ where: { targetKind_targetId_reporterId: { targetKind: kind, targetId, reporterId: userId } } })) throw new Error("You have already reported this");
    await tx.socialReport.create({ data: { targetKind: kind, targetId, reelId, reporterId: userId, reason: why } });
    // Several different people reporting the same thing hides it until the platform has looked.
    const distinct = (await tx.socialReport.findMany({ where: { targetKind: kind, targetId, status: "OPEN" }, select: { reporterId: true } })).length;
    if (kind === "REEL" && distinct >= REPORTS_TO_HIDE_REEL) await tx.reel.update({ where: { id: targetId }, data: { status: "HIDDEN", reviewNote: "Hidden while reports are checked" } });
    if (kind === "COMMENT" && distinct >= REPORTS_TO_HIDE_COMMENT) {
      await tx.reelComment.update({ where: { id: targetId }, data: { status: "HIDDEN" } });
      await tx.reelComment.updateMany({ where: { parentId: targetId }, data: { status: "HIDDEN" } });
    }
  });
}

/** The properties a listed agent can attach to a reel: their own company's published listings. */
export async function listingChoices(userId: string) {
  return system(async (tx) => {
    const p = await tx.agentProfile.findFirst({ where: { userId, listed: true }, orderBy: { createdAt: "asc" } });
    if (!p) return { listed: false as const, listings: [] };
    return { listed: true as const, listings: await tx.listing.findMany({ where: { companyId: p.companyId, status: "PUBLISHED" }, orderBy: { publishedAt: "desc" }, take: 100, select: { id: true, title: true, city: true } }) };
  });
}

/** The picture of the newest published reel, shown while someone swipes from the home page towards reels. */
export async function latestReelPoster(): Promise<string | null> {
  const r = await withPublic((tx) => tx.reel.findFirst({ where: { status: "PUBLISHED", posterKey: { not: "" } }, orderBy: { publishedAt: "desc" }, select: { id: true, posterKey: true } }));
  return r?.posterKey ? `/reels/${r.id}/poster?v=${encodeURIComponent((r.posterKey.split("/").pop() ?? "1").slice(0, 40))}` : null;
}
