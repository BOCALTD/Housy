"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Housy's pop-up messages, in Celia's style: a dark card at the top centre with a coloured bar and icon (green success, red
 * error, gold warning, blue information). One at a time: a new message replaces the one showing, so they never pile up.
 * Each fades in from the left and, after 5 to 8 seconds (longer for errors and for messages with a button), fades out to
 * the left. Pointing at it or focusing it holds it; the close button or Escape dismisses it.
 */
export type ToastKind = "success" | "error" | "warning" | "info" | "message";
export type ToastOptions = { description?: string; duration?: number; action?: { label: string; onClick: () => void | Promise<void> }; id?: string };
type Item = { key: number; kind: ToastKind; title: string } & ToastOptions;

const MIN_MS = 5000, MAX_MS = 8000;
const DEFAULT_MS: Record<ToastKind, number> = { success: 5500, info: 5500, message: 6000, warning: 7000, error: 8000 };
/** How long a message stays: its own wish, kept between 5 and 8 seconds. */
export const toastDuration = (kind: ToastKind, wanted?: number, hasAction = false) =>
  Math.min(MAX_MS, Math.max(MIN_MS, wanted ?? (hasAction ? MAX_MS : DEFAULT_MS[kind])));

let current: Item | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function show(kind: ToastKind, title: string, o: ToastOptions = {}) {
  current = { key: ++seq, kind, title: String(title), ...o };
  emit();
  return current.key;
}

export const toast = Object.assign((title: string, o?: ToastOptions) => show("message", title, o), {
  success: (title: string, o?: ToastOptions) => show("success", title, o),
  error: (title: string, o?: ToastOptions) => show("error", title, o),
  warning: (title: string, o?: ToastOptions) => show("warning", title, o),
  info: (title: string, o?: ToastOptions) => show("info", title, o),
  message: (title: string, o?: ToastOptions) => show("message", title, o),
  dismiss: () => { current = null; emit(); },
});

const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
const snapshot = () => current;

const ICONS: Record<ToastKind, React.ReactNode> = {
  success: <path d="M20 6 9 17l-5-5" />,
  error: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></>,
  warning: <><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17h.01" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 16v-4.5M12 8h.01" /></>,
  message: <><path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z" /></>,
};
const LEAVE_MS = 260;

export function Toaster() {
  const want = useSyncExternalStore(subscribe, snapshot, () => null);
  const [shown, setShown] = useState<Item | null>(null);
  const [phase, setPhase] = useState<"in" | "out">("in");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const left = useRef(0);
  const started = useRef(0);

  // A new message: let the one showing fade out first, then bring the new one in. Dismissed: fade out.
  useEffect(() => {
    if (want?.key === shown?.key) return;
    if (!shown) { if (want) { setShown(want); setPhase("in"); } return; }
    setPhase("out");
    const t = setTimeout(() => { setShown(want); setPhase("in"); }, LEAVE_MS);
    return () => clearTimeout(t);
  }, [want, shown]);

  const run = (ms: number) => { clearTimeout(timer.current); left.current = ms; started.current = Date.now(); timer.current = setTimeout(() => { if (current?.key === shown?.key) toast.dismiss(); }, ms); };
  const hold = () => { clearTimeout(timer.current); left.current = Math.max(1200, left.current - (Date.now() - started.current)); };
  useEffect(() => {
    if (!shown) return;
    run(toastDuration(shown.kind, shown.duration, !!shown.action));
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open], [role=dialog]")) toast.dismiss(); };
    window.addEventListener("keydown", esc);
    return () => { clearTimeout(timer.current); window.removeEventListener("keydown", esc); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.key]);

  if (!shown) return <div className="hx-toasts" aria-live="polite" />;
  const t = shown;
  return (
    <div className="hx-toasts" aria-live={t.kind === "error" ? "assertive" : "polite"}>
      <div key={t.key} data-toast data-type={t.kind} className={`hx-toast ${t.kind} ${phase === "out" ? "is-leaving" : "is-entering"}`}
        role={t.kind === "error" ? "alert" : "status"} onMouseEnter={hold} onMouseLeave={() => run(left.current)} onFocus={hold} onBlur={() => run(left.current)}>
        <svg className="hx-toast-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{ICONS[t.kind]}</svg>
        <div className="hx-toast-text">
          <strong>{t.title}</strong>
          {t.description ? <span>{t.description}</span> : null}
        </div>
        {t.action ? <button type="button" className="hx-toast-action" onClick={() => { const a = t.action!; toast.dismiss(); void a.onClick(); }}>{t.action.label}</button> : null}
        <button type="button" className="hx-toast-close" data-close-button aria-label="Close the message" onClick={() => toast.dismiss()}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
        <span className="hx-toast-bar" style={{ animationDuration: `${toastDuration(t.kind, t.duration, !!t.action)}ms` }} aria-hidden="true" />
      </div>
    </div>
  );
}
