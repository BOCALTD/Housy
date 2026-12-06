"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Toaster, toast } from "./toast";
import { undoAction } from "@/app/undo-actions";
import { UNDO_SHOWN_MS } from "@/lib/undo-shown";

/** The pop-up message area (top centre, one message at a time), and right-click / long-press undo for recent actions. */
export function AppToaster() {
  return <><Toaster /><UndoLater /></>;
}

/**
 * Every server action reports back by adding ?error=, ?notice= (success) or ?warning= to the page it returns to. This shows that
 * message as a toast on whichever page it lands on, then takes it out of the address so a refresh or a shared link does not
 * show it again.
 */
export function UrlToasts() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const shown = useRef("");
  useEffect(() => {
    const error = params.get("error"), notice = params.get("notice"), warning = params.get("warning"), undo = params.get("undo");
    if (!error && !notice && !warning) return;
    const key = `${path}|${error}|${notice}|${warning}`;
    if (shown.current === key) return;
    shown.current = key;
    if (error) toast.error(error);
    if (warning) toast.warning(warning);
    if (notice && undo) showUndo(notice, () => undoAction(undo), () => router.refresh());
    else if (notice) toast.success(notice);
    const rest = new URLSearchParams(params.toString());
    rest.delete("error"); rest.delete("notice"); rest.delete("warning"); rest.delete("undo");
    const q = rest.toString();
    router.replace(`${path}${q ? `?${q}` : ""}${window.location.hash}`, { scroll: false });
  }, [params, path, router]);
  return null;
}

// ---------- Undo, now and later ----------

type UndoRun = () => Promise<{ ok: true; message: string } | { ok: false; error: string } | void>;
type UndoEntry = { id: number; label: string; run: UndoRun; after?: () => void; until: number; anchors: Element[] };
/** The server keeps an undo for two minutes; offering it a little less leaves room for the request. */
const UNDO_LATER_MS = 110_000;
let entries: UndoEntry[] = [];
let lastTouched: { el: Element; at: number } | null = null;
let undoSeq = 0;

/** The element the person last pressed, and its containers up to (not including) the page itself: where "undo later" lives. */
function anchorsOf(el: Element | null): Element[] {
  const out: Element[] = [];
  for (let e = el; e && e !== document.body; e = e.parentElement) {
    if (e.id === "main" || e.tagName === "MAIN" || e.classList.contains("frame")) break;
    out.push(e);
  }
  return out;
}
const touchScreen = () => typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;

async function runUndo(e: UndoEntry) {
  entries = entries.filter((x) => x.id !== e.id);
  const r = await e.run().catch(() => ({ ok: false as const, error: "That could not be undone. Try again." }));
  if (r && "ok" in r && !r.ok) { toast.error(r.error); return; }
  toast.success(r && "message" in r ? r.message : "Undone.");
  e.after?.();
}

/**
 * A success message with an Undo button. `run` reverses the action (on the server); `after` refreshes what the page shows.
 * Missed the button? For the next two minutes, right-click (or long-press on a phone) what was acted on to undo it.
 */
export function showUndo(message: string, run: UndoRun, after?: () => void) {
  const near = lastTouched && Date.now() - lastTouched.at < 20_000 ? lastTouched.el : null;
  const entry: UndoEntry = { id: ++undoSeq, label: message, run, after, until: Date.now() + UNDO_LATER_MS, anchors: anchorsOf(near) };
  entries = [entry, ...entries.filter((x) => x.until > Date.now())].slice(0, 12);
  toast.success(message, {
    duration: UNDO_SHOWN_MS,
    description: entry.anchors.length ? (touchScreen() ? "Missed it? Press and hold it to undo." : "Missed it? Right-click it to undo.") : undefined,
    action: { label: "Undo", onClick: () => runUndo(entry) },
  });
}

/** The recent action that the pressed spot belongs to, if any (the newest wins). */
function entryFor(target: Element): UndoEntry | null {
  const now = Date.now();
  entries = entries.filter((x) => x.until > now);
  for (const e of entries) {
    const a = e.anchors.find((x) => x.isConnected);
    if (a && a.contains(target)) return e;
  }
  return null;
}

/** The small "Undo" menu that right-click or a long press opens on something just acted on. */
function UndoLater() {
  const [menu, setMenu] = useState<{ e: UndoEntry; x: number; y: number } | null>(null);
  useEffect(() => {
    const touched = (ev: Event) => { const t = ev.target as Element | null; if (t && t.nodeType === 1) lastTouched = { el: t, at: Date.now() }; };
    const open = (target: Element, x: number, y: number) => { const e = entryFor(target); if (!e) return false; setMenu({ e, x, y }); return true; };
    const ctx = (ev: MouseEvent) => { const t = ev.target as Element; if (open(t, ev.clientX, ev.clientY)) ev.preventDefault(); };
    // Long press: half a second without moving. The click that follows the press is swallowed so the button is not pressed again.
    let press: { t: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
    // Some phones follow a long press with a click on the held button, some do not: ignore only that click, briefly.
    let swallow: { el: Element; until: number } | null = null;
    const down = (ev: PointerEvent) => {
      if (ev.pointerType === "mouse") return;
      const target = ev.target as Element;
      if (!entryFor(target)) return;
      press = { x: ev.clientX, y: ev.clientY, t: setTimeout(() => { if (open(target, ev.clientX, ev.clientY)) { swallow = { el: target, until: Date.now() + 800 }; navigator.vibrate?.(12); } press = null; }, 520) };
    };
    const move = (ev: PointerEvent) => { if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 10) { clearTimeout(press.t); press = null; } };
    const up = () => { if (press) { clearTimeout(press.t); press = null; } };
    const click = (ev: MouseEvent) => {
      const t = ev.target as Element;
      if (swallow && Date.now() < swallow.until && swallow.el.contains(t) && !t.closest?.(".hx-undo-menu")) { ev.preventDefault(); ev.stopPropagation(); }
      swallow = null;
    };
    document.addEventListener("pointerdown", touched, true);
    document.addEventListener("submit", touched, true);
    document.addEventListener("contextmenu", ctx, true);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("pointerdown", touched, true);
      document.removeEventListener("submit", touched, true);
      document.removeEventListener("contextmenu", ctx, true);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      document.removeEventListener("click", click, true);
    };
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = (ev: Event) => { if (ev.type === "keydown" && (ev as KeyboardEvent).key !== "Escape") return; if (ev.type !== "keydown" && (ev.target as Element).closest?.(".hx-undo-menu")) return; setMenu(null); };
    const t = setTimeout(() => { document.addEventListener("pointerdown", close, true); document.addEventListener("keydown", close, true); window.addEventListener("scroll", close, true); }, 0);
    return () => { clearTimeout(t); document.removeEventListener("pointerdown", close, true); document.removeEventListener("keydown", close, true); window.removeEventListener("scroll", close, true); };
  }, [menu]);
  if (!menu) return null;
  const w = 280, x = Math.max(8, Math.min(menu.x, window.innerWidth - w - 8)), y = Math.max(8, Math.min(menu.y, window.innerHeight - 140));
  return (
    <div className="hx-undo-menu" role="menu" aria-label="Undo a recent action" style={{ left: x, top: y, width: w }}>
      <p className="hx-undo-what">{menu.e.label}</p>
      <button type="button" role="menuitem" className="hx-undo-go" autoFocus onClick={() => { const e = menu.e; setMenu(null); void runUndo(e); }}>↶ Undo this</button>
      <button type="button" role="menuitem" className="hx-undo-no" onClick={() => setMenu(null)}>Not now</button>
    </div>
  );
}
