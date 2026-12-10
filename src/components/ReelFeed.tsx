"use client";

import { useMediaAway } from "@/lib/use-media-away";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components/toast";
import ShareButton from "@/components/ShareButton";
import { RepostButton } from "@/components/RepostButton";
import { shareText } from "@/lib/share-rules";
import { PLATFORM_NAME } from "@/lib/labels";
import type { ReelCard } from "@/lib/services/reels";
import { commentOn, commentsPage, editReelComment, followAgent, reelCommentsLive, likeComment, likeReel, morePage, removeComment, reportComment, reportReel, saveReel, watched } from "@/app/reels/live-actions";
import { CommentThread, type ThreadActions } from "./CommentThread";
import { Reactions } from "./Reactions";
import { showUndo } from "./Toasts";
import { reactionSummaryAction } from "@/app/reaction-actions";
import type { Summary } from "@/lib/services/reactions";
import type { ThreadComment } from "@/lib/comment-rules";

type Tab = "foryou" | "following" | "trending";
import type { ReelFilter } from "@/lib/services/reels";
type Sheet = null | { kind: "signin"; verb: string; reelId: string } | { kind: "comments"; reel: ReelCard } | { kind: "more"; reel: ReelCard };

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "A";
const short = (n: number) => (n >= 1_000_000 ? `${Math.round(n / 100_000) / 10}m` : n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));
const ago = (d: Date | string) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d`;
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

const Heart = ({ on }: { on: boolean }) => <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M12 20.5s-7.5-4.6-9.3-9.4C1.4 7.7 3.6 4.5 7 4.5c2 0 3.5 1.2 5 3 1.5-1.8 3-3 5-3 3.4 0 5.6 3.2 4.3 6.6-1.8 4.8-9.3 9.4-9.3 9.4Z" /></svg>;
const Bubble = () => <svg width="27" height="27" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M20.5 12a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.2-4.1A8.5 8.5 0 1 1 20.5 12Z" /></svg>;
const Mark = ({ on }: { on: boolean }) => <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M6 3.5h12v17l-6-4.2-6 4.2v-17Z" /></svg>;
const Dots = () => <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>;
const Sound = ({ off }: { off: boolean }) => <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />{off ? <path d="m16 9.5 5 5m0-5-5 5" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}</svg>;

/**
 * Reels as a full-screen vertical feed: swipe or scroll up for the next one. Anyone can watch; liking, saving, commenting,
 * sharing and following ask a visitor to sign in or create an account first. Each clip is fetched once: the next one starts
 * loading in the background, and clips already watched play again from the browser and the app's cache without downloading.
 */
export function ReelFeed({ initial, pages, tab, signedIn, canPost, filter = null, showAllHref = null }: { initial: ReelCard[]; pages: number; tab: Tab; signedIn: boolean; canPost: boolean; filter?: ReelFilter | null; /** Set when a filter left nothing: the empty screen offers every reel instead. */ showAllHref?: string | null }) {
  const [rows, setRows] = useState(initial);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(pages);
  const [active, setActive] = useState(0);
  const [muted, setMuted] = useState(true);
  const [paused, setPaused] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  // Dislike and "take back my share" live in the reel's More panel; their counts load when it opens.
  const [moreSummary, setMoreSummary] = useState<{ id: string; s: Summary } | null>(null);
  useEffect(() => {
    if (sheet?.kind !== "more" || !signedIn) return;
    const id = sheet.reel.id;
    void reactionSummaryAction("REEL", id).then((r) => { if (r.ok) setMoreSummary({ id, s: r.summary }); });
  }, [sheet, signedIn]);
  const [burst, setBurst] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const loaded = useRef(new Set<number>([0, 1]));
  const box = useRef<HTMLDivElement>(null);
  const vids = useRef(new Map<number, HTMLVideoElement>());
  // Songs that are not mixed into the clip play alongside it, kept in step with the picture.
  const songs = useRef(new Map<number, HTMLAudioElement>());
  useMediaAway(() => [...vids.current.values(), ...songs.current.values()]);
  const loading = useRef(false);
  const tap = useRef<{ t: number; timer: ReturnType<typeof setTimeout> | null }>({ t: 0, timer: null });

  // The feed fills exactly the rest of the screen: everything above it is measured (the demo notice, the top bar, the
  // For you / Property reels switch), so the caption and buttons at the bottom of a reel are never pushed below the screen.
  useEffect(() => {
    const set = () => {
      const el = box.current;
      if (!el) return;
      const top = Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY));
      const tabs = document.querySelector(".tabbar") as HTMLElement | null;
      const b = tabs && getComputedStyle(tabs).display !== "none" ? tabs.offsetHeight : 0;
      el.style.setProperty("--rf-top", `${top}px`);
      el.style.setProperty("--rf-bottom", `${b}px`);
      // The filter and its note sit outside the feed, fixed to the screen, so they read the same offset from the page.
      el.closest<HTMLElement>(".rf-page")?.style.setProperty("--rf-top", `${top}px`);
      if (window.scrollY) window.scrollTo({ top: 0 });
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(document.body);
    window.addEventListener("resize", set);
    return () => { ro.disconnect(); window.removeEventListener("resize", set); };
  }, []);

  // Whichever reel is mostly on screen is the one playing.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => {
      for (const e of es) if (e.isIntersecting && e.intersectionRatio >= 0.6) setActive(Number((e.target as HTMLElement).dataset.i));
    }, { root: el, threshold: [0.6] });
    el.querySelectorAll<HTMLElement>(".rf-slide").forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, [rows.length]);

  // Changing reel starts the new one and pauses the rest. This runs only when the reel changes: a like, comment or follow
  // updates the counts in `rows`, and re-running it then would seek the playing clip and cut its sound for a moment.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => {
    setPaused(false); setProgress(0);
    vids.current.forEach((v, i) => {
      if (i === active) { if (v.paused) v.play().catch(() => { /* autoplay with sound blocked: stays paused until a tap */ }); }
      else v.pause();
    });
    songs.current.forEach((a, i) => { if (i !== active) a.pause(); });
    const r = rowsRef.current[active];
    const timer = r && signedIn ? setTimeout(() => void watched(r.id, 3), 3000) : null;
    return () => { if (timer) clearTimeout(timer); };
  }, [active, signedIn]);

  useEffect(() => {
    // Load this one and the next two in the background; nothing is ever unloaded, so going back never downloads again.
    for (const i of [active - 1, active, active + 1, active + 2]) if (i >= 0 && i < rows.length) loaded.current.add(i);
    // Near the end, fetch the next page.
    if (active >= rows.length - 2 && page + 1 < total && !loading.current) {
      loading.current = true;
      morePage(tab, page + 1, filter).then((m) => {
        setRows((old) => [...old, ...m.rows.filter((x) => !old.some((o) => o.id === x.id))]);
        setPage(m.page); setTotal(m.pages);
      }).catch(() => {}).finally(() => { loading.current = false; });
    }
  }, [active, rows.length, page, total, tab, filter]);

  useEffect(() => { vids.current.forEach((v) => { v.muted = muted; }); songs.current.forEach((a) => { a.muted = muted; }); }, [muted]);

  /** Keep a separately played song with its clip: same play and pause, and back in step if it drifts or the clip loops. */
  function syncSong(i: number, r: ReelCard, v: HTMLVideoElement, ev: "play" | "pause" | "time") {
    const a = songs.current.get(i);
    if (!a || !r.music || r.music.mixed) return;
    const want = r.music.startSec + v.currentTime;
    if (ev === "pause") { a.pause(); return; }
    if (ev === "play") { a.volume = r.music.volume / 100; v.volume = r.music.originalVolume / 100; a.muted = v.muted; a.currentTime = want; void a.play().catch(() => {}); return; }
    if (!v.paused && Math.abs(a.currentTime - want) > 0.35) a.currentTime = want;
  }

  const go = useCallback((d: number) => {
    const el = box.current; if (!el) return;
    const next = Math.max(0, Math.min(rows.length - 1, active + d));
    el.querySelector<HTMLElement>(`.rf-slide[data-i="${next}"]`)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [active, rows.length]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (sheet || (e.target as HTMLElement)?.closest("input, textarea, select, dialog")) return;
      if (e.key === "ArrowDown" || e.key === "j") { e.preventDefault(); go(1); }
      if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); go(-1); }
      if (e.key === "m") setMuted((m) => !m);
      if (e.key === " ") { e.preventDefault(); togglePlay(); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  // A mouse wheel or trackpad flick moves exactly one reel and glides there. Left to itself, the wheel nudges the feed a
  // little per notch and the snap then jerks it, sometimes past a reel.
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let lock = 0, acc = 0, quietTimer: ReturnType<typeof setTimeout> | undefined;
    const wheel = (e: WheelEvent) => {
      if (sheet || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const now = Date.now();
      acc += e.deltaY;
      clearTimeout(quietTimer); quietTimer = setTimeout(() => { acc = 0; }, 180);
      if (now < lock || Math.abs(acc) < 30) return;
      goRef.current(acc > 0 ? 1 : -1);
      acc = 0; lock = now + 700;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { el.removeEventListener("wheel", wheel); clearTimeout(quietTimer); };
  }, [sheet]);

  function togglePlay() {
    const v = vids.current.get(active); if (!v) return;
    if (v.paused) { v.play().catch(() => {}); setPaused(false); } else { v.pause(); setPaused(true); }
  }
  const patch = (id: string, p: Partial<ReelCard>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const needSignIn = (verb: string, reelId: string) => setSheet({ kind: "signin", verb, reelId });

  async function like(r: ReelCard, fromTap = false) {
    if (!signedIn) return needSignIn("like reels", r.id);
    if (fromTap) { setBurst(r.id); setTimeout(() => setBurst(null), 700); if (r.liked) return; }
    patch(r.id, { liked: !r.liked, likes: r.likes + (r.liked ? -1 : 1) });
    const out = await likeReel(r.id);
    if (!out.ok) { patch(r.id, { liked: r.liked, likes: r.likes }); if (out.signIn) needSignIn("like reels", r.id); else toast.error(out.error ?? "That did not work"); }
    else {
      patch(r.id, { liked: out.liked, likes: out.count });
      showUndo(out.liked ? "Liked" : "Like removed", async () => {
        const u = await likeReel(r.id);
        if (u.ok) patch(r.id, { liked: u.liked, likes: u.count });
        return u.ok ? { ok: true as const, message: "Undone." } : { ok: false as const, error: u.error ?? "That could not be undone." };
      });
    }
  }
  async function save(r: ReelCard) {
    if (!signedIn) return needSignIn("save reels", r.id);
    patch(r.id, { saved: !r.saved });
    const out = await saveReel(r.id);
    if (!out.ok) { patch(r.id, { saved: r.saved }); toast.error(out.error ?? "That did not work"); }
    else showUndo(out.saved ? "Saved to your reels" : "Removed from your saved reels", async () => {
      const u = await saveReel(r.id);
      if (u.ok) patch(r.id, { saved: u.saved });
      return u.ok ? { ok: true as const, message: "Undone." } : { ok: false as const, error: u.error ?? "That could not be undone." };
    });
  }
  async function followIt(r: ReelCard) {
    if (!signedIn) return needSignIn("follow agents", r.id);
    const on = !r.following;
    setRows((rs) => rs.map((x) => (x.authorId === r.authorId ? { ...x, following: on } : x)));
    const out = await followAgent(r.authorId, on);
    if (!out.ok) { setRows((rs) => rs.map((x) => (x.authorId === r.authorId ? { ...x, following: !on } : x))); toast.error(out.error ?? "That did not work"); }
    else showUndo(on ? `Following ${r.authorName}` : `Stopped following ${r.authorName}`, async () => {
      const u = await followAgent(r.authorId, !on);
      if (u.ok) setRows((rs) => rs.map((x) => (x.authorId === r.authorId ? { ...x, following: !on } : x)));
      return u.ok ? { ok: true as const, message: "Undone." } : { ok: false as const, error: u.error ?? "That could not be undone." };
    });
  }

  function onTap(r: ReelCard) {
    const now = Date.now();
    if (now - tap.current.t < 280) { if (tap.current.timer) clearTimeout(tap.current.timer); tap.current = { t: 0, timer: null }; void like(r, true); return; }
    tap.current.t = now;
    tap.current.timer = setTimeout(() => { togglePlay(); tap.current.timer = null; }, 280);
  }

  if (!rows.length) {
    return (
      <div className="rf rf-empty" ref={box}>
        {/* One message only: a filter that left nothing says so and offers every reel; otherwise there are no reels at all yet. */}
        <div className="rf-empty-inner" role="status">
          {showAllHref ? (
            <>
              <p><strong>No reels fit this filter yet.</strong></p>
              <p className="small">Try a nearby area or a higher budget.</p>
              <div className="rf-empty-actions"><Link className="btn primary" href={showAllHref}>Show all reels</Link><Link className="btn" href="/">Browse properties</Link></div>
            </>
          ) : (
            <>
              <p>{tab === "following" ? "Follow agents and their reels will show here." : "No reels yet."}</p>
              {canPost ? <Link className="btn primary" href="/reels/new">Post the first reel</Link> : <Link className="btn" href="/">Browse properties</Link>}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="rf" ref={box} role="region" aria-roledescription="reels feed" aria-label="Property reels">
      {rows.map((r, i) => {
        const near = loaded.current.has(i);
        return (
          <section key={r.id} className={`rf-slide${i === active ? " is-on" : ""}`} data-i={i} aria-label={`Reel ${i + 1} of ${rows.length}${r.caption ? `: ${r.caption}` : ""}`}>
            <video
              ref={(v) => { if (v) vids.current.set(i, v); else vids.current.delete(i); }}
              className="rf-video" src={near ? `/reels/${r.id}/video` : undefined} poster={r.poster ?? undefined} preload={i === active || i === active + 1 ? "auto" : "metadata"}
              muted={muted} loop playsInline aria-label={r.caption || "Property reel"}
              onTimeUpdate={(e) => { const v = e.currentTarget; if (i === active) setProgress(v.duration ? v.currentTime / v.duration : 0); syncSong(i, r, v, "time"); }}
              onPlay={(e) => syncSong(i, r, e.currentTarget, "play")} onPause={(e) => syncSong(i, r, e.currentTarget, "pause")}
            />
            {r.music && !r.music.mixed ? (
              <audio ref={(a) => { if (a) songs.current.set(i, a); else songs.current.delete(i); }} src={near ? `/music/${r.music.trackId}/audio` : undefined} preload={i === active ? "auto" : "none"} muted={muted} />
            ) : null}
            <button type="button" className="rf-tap" aria-label={paused && i === active ? "Play" : "Pause or play. Double tap to like"} onClick={() => onTap(r)} />
            {paused && i === active ? <span className="rf-paused" aria-hidden="true"><svg width="64" height="64" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l10.5-6.5z" /></svg></span> : null}
            {burst === r.id ? <span className="rf-burst" aria-hidden="true"><Heart on /></span> : null}

            <div className="rf-rail">
              <div className="rf-avatar-wrap">
                <Link className="rf-avatar" href={`/agents/${r.authorId}`} aria-label={`${r.authorName}'s profile`} data-initials={r.authorAvatar ? undefined : initials(r.authorName)}>{r.authorAvatar ? <img src={r.authorAvatar} alt="" /> : null}</Link>
                {!r.mine && !r.following ? <button type="button" className="rf-follow" onClick={() => followIt(r)} aria-label={`Follow ${r.authorName}`}><span aria-hidden="true">+</span></button> : null}
              </div>
              <button type="button" className={`rf-act${r.liked ? " on" : ""}`} onClick={() => like(r)} aria-pressed={r.liked} aria-label={`${r.liked ? "Unlike" : "Like"}, ${r.likes} likes`}>
                <span className="rf-ico"><Heart on={r.liked} /></span><span className="rf-n">{short(r.likes)}</span>
              </button>
              <button type="button" className="rf-act" onClick={() => setSheet({ kind: "comments", reel: r })} aria-label={`Comments, ${r.comments}`}>
                <span className="rf-ico"><Bubble /></span><span className="rf-n">{short(r.comments)}</span>
              </button>
              {signedIn ? (
                <ShareButton kind="reel" rail path={`/reels/${r.id}`} reelId={r.id} count={r.shares} signedIn={signedIn} video={`/reels/${r.id}/video`} poster={r.poster}
                  title={r.caption || r.listingTitle || "Property reel"}
                  text={shareText("reel", { title: r.caption || r.listingTitle || `A property reel by ${r.authorName}`, place: r.city, by: r.companyName ? `${r.authorName}, ${r.companyName}` : r.authorName }, PLATFORM_NAME)} />
              ) : (
                <button type="button" className="rf-act" onClick={() => needSignIn("share reels", r.id)} aria-label={`Share, ${r.shares} shares`}>
                  <span className="rf-ico"><svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 3 11 14M22 3l-7 19-4-8-8-4 19-7Z" /></svg></span><span className="rf-n">{short(r.shares)}</span>
                </button>
              )}
              {r.mine ? null : <RepostButton key={`rp-${r.id}`} kind="REEL" id={r.id} rail initial={{ reposts: r.reposts, mine: r.reposted }} signedIn={signedIn} onSignIn={() => needSignIn("repost reels", r.id)} onChange={(x) => patch(r.id, { reposts: x.reposts, reposted: x.mine })} />}
              <button type="button" className={`rf-act${r.saved ? " on" : ""}`} onClick={() => save(r)} aria-pressed={r.saved} aria-label={r.saved ? "Saved. Remove from saved" : "Save"}>
                <span className="rf-ico"><Mark on={r.saved} /></span>
              </button>
              <button type="button" className="rf-act" onClick={() => setSheet({ kind: "more", reel: r })} aria-label="More">
                <span className="rf-ico"><Dots /></span>
              </button>
            </div>

            <div className="rf-info">
              <div className="rf-who">
                <Link className="rf-name" href={`/agents/${r.authorId}`}><strong>{r.authorName}</strong></Link>
                {r.companyName ? <span className="rf-co">{r.companyName}</span> : null}
              </div>
              {r.caption ? <Caption text={r.caption} /> : null}
              {r.music ? <p className="rf-song"><svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M9 18V6l11-2v12" stroke="currentColor" strokeWidth="2" fill="none" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></svg><span>{r.music.title} · {r.music.artist}</span></p> : null}
              <div className="rf-meta">
                {r.city ? <span className="rf-chip"><svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 21s-7-6.3-7-11.5A7 7 0 0 1 19 9.5C19 14.7 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></svg>{r.city}</span> : null}
                {r.listingRef ? <Link className="rf-chip rf-chip-prop" href={`/properties/${r.listingRef}`}>See the property</Link> : null}
                {r.why[0] ? <span className="rf-why">{r.why[0]}</span> : null}
              </div>
            </div>
            {i === active ? <div className="rf-progress" aria-hidden="true"><i style={{ transform: `scaleX(${progress})` }} /></div> : null}
          </section>
        );
      })}

      <div className="rf-top">
        <button type="button" className="rf-mute rf-top-left" onClick={() => setMuted((m) => !m)} aria-pressed={!muted} aria-label={muted ? "Turn sound on" : "Turn sound off"}><Sound off={muted} /></button>
        {canPost ? <Link className="rf-post rf-top-right" href="/reels/new" aria-label="Post a reel">+</Link> : null}
      </div>

      {sheet ? <SheetView sheet={sheet} signedIn={signedIn} moreSummary={moreSummary} onClose={() => setSheet(null)} onCommented={(id, d) => patch(id, { comments: Math.max(0, (rows.find((x) => x.id === id)?.comments ?? 0) + d) })} onSignIn={(verb, id) => setSheet({ kind: "signin", verb, reelId: id })} /> : null}
    </div>
  );
}

function Caption({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 90;
  if (!long) return <p className="rf-caption">{text}</p>;
  return (
    <button type="button" className="rf-caption rf-caption-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
      {open ? text : `${text.slice(0, 88).trimEnd()}…`} <span className="rf-more-word">{open ? "less" : "more"}</span>
    </button>
  );
}

const COMMENT_RULES = "Be kind and stay on topic. Links are not allowed.";
const reelThreadActions = (reelId: string): ThreadActions => ({
  post: (body, replyTo) => commentOn(reelId, body, replyTo),
  like: (id) => likeComment(id),
  remove: (id) => removeComment(id),
  report: (id, reason) => reportComment(id, reason),
  edit: (id, body) => editReelComment(id, body),
  live: (since, typing) => reelCommentsLive(reelId, since, typing),
});

function SheetView({ sheet, signedIn, moreSummary, onClose, onCommented, onSignIn }: { sheet: NonNullable<Sheet>; signedIn: boolean; moreSummary: { id: string; s: Summary } | null; onClose: () => void; onCommented: (id: string, delta: number) => void; onSignIn: (verb: string, id: string) => void }) {
  const first = useRef<HTMLButtonElement>(null);
  const [comments, setComments] = useState<ThreadComment[] | null>(null);
  const [cPage, setCPage] = useState({ page: 0, pages: 1, total: 0 });
  const [reason, setReason] = useState("");
  const reelId = sheet.kind === "signin" ? sheet.reelId : sheet.reel.id;
  const back = `/reels?r=${encodeURIComponent(reelId)}`;

  // The feed re-renders several times a second while a video plays, handing down a new onClose each time. Keep the latest in a
  // ref and focus the sheet once per opening, or focus is pulled out of the comment box mid-sentence and Enter closes the sheet.
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const opened = sheet.kind === "signin" ? `s:${sheet.reelId}` : `${sheet.kind}:${sheet.reel.id}`;
  useEffect(() => {
    first.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) closeRef.current(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [opened]);
  useEffect(() => {
    if (sheet.kind !== "comments") return;
    commentsPage(sheet.reel.id, 0).then((c) => { setComments(c.rows); setCPage({ page: c.page, pages: c.pages, total: c.total }); }).catch(() => setComments([]));
  }, [sheet]);

  async function more() {
    if (sheet.kind !== "comments") return [];
    const c = await commentsPage(sheet.reel.id, cPage.page + 1);
    setCPage({ page: c.page, pages: c.pages, total: c.total });
    return c.rows;
  }
  async function report(e: React.FormEvent) {
    e.preventDefault();
    if (sheet.kind !== "more") return;
    const out = await reportReel(sheet.reel.id, reason);
    if (!out.ok) { if (out.signIn) onSignIn("report a reel", sheet.reel.id); else toast.error(out.error ?? "That did not work"); return; }
    toast.success("Thank you. The platform team will look at it."); onClose();
  }

  const title = sheet.kind === "signin" ? `Join to ${sheet.verb}` : sheet.kind === "comments" ? `Comments${cPage.total ? ` (${cPage.total})` : ""}` : "More";
  return (
    <div className="rf-sheet-back" onClick={onClose}>
      <div className="rf-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="rf-sheet-head">
          <span className="rf-grip" aria-hidden="true" />
          <h2>{title}</h2>
          <button ref={first} type="button" className="rf-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        {sheet.kind === "signin" ? (
          <div className="stack rf-sheet-body">
            <p className="muted">Watching is free for everyone. To like, comment, share, save and follow agents, sign in or create a free account. It takes a minute.</p>
            <Link className="btn primary" href={`/login?next=${encodeURIComponent(back)}`}>Sign in</Link>
            <Link className="btn" href={`/join?as=personal&next=${encodeURIComponent(back)}`}>Create a free account</Link>
          </div>
        ) : null}

        {sheet.kind === "comments" ? (
          <div className="rf-sheet-body rf-comments">
            {comments === null ? <p className="muted small">Loading…</p> : (
              <CommentThread initial={comments} total={cPage.total} signedIn={signedIn} onSignIn={() => onSignIn("comment", sheet.reel.id)}
                actions={reelThreadActions(sheet.reel.id)} hasMore={cPage.page + 1 < cPage.pages} onMore={more}
                onCount={(d) => { setCPage((p) => ({ ...p, total: Math.max(0, p.total + d) })); onCommented(sheet.reel.id, d); }} rules={COMMENT_RULES} />
            )}
          </div>
        ) : null}

        {sheet.kind === "more" ? (
          <div className="stack rf-sheet-body">
            {sheet.reel.listingRef ? <Link className="btn" href={`/properties/${sheet.reel.listingRef}`}>See the property{sheet.reel.listingTitle ? `: ${sheet.reel.listingTitle}` : ""}</Link> : null}
{sheet.reel.music ? <p className="small muted">Music: {sheet.reel.music.title} by {sheet.reel.music.artist}, used under {sheet.reel.music.licence}.</p> : null}
            {signedIn && moreSummary?.id === sheet.reel.id ? <Reactions kind="REEL" id={sheet.reel.id} initial={moreSummary.s} signedIn noLike /> : null}
            <Link className="btn" href={`/agents/${sheet.reel.authorId}`}>{sheet.reel.authorName}&apos;s profile</Link>
            <Link className="btn" href={`/reels/${sheet.reel.id}`}>Open this reel on its own page</Link>
            {signedIn && !sheet.reel.mine ? (
              <form className="stack" onSubmit={report}>
                <label className="field">Report this reel<input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} placeholder="What is wrong?" /></label>
                <button className="btn" type="submit">Send report</button>
              </form>
            ) : null}
            {!signedIn ? <button type="button" className="btn" onClick={() => onSignIn("report a reel", sheet.reel.id)}>Report this reel</button> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
