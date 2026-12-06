"use client";

import { useState } from "react";
import { toast } from "@/components/toast";
import { repostAction } from "@/app/reaction-actions";
import type { RepostState } from "@/lib/services/reposts";
import { showUndo } from "./Toasts";

export const RepostIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m17 2 4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14" /><path d="m7 22-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" />
  </svg>
);

const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1).replace(/\.0$/, "")}K` : String(n));

/**
 * Repost a property or reel to your followers on Housy (Share is for sending it out of Housy). Changes at once, in place, with Undo
 * on the message (and by right-click or press-and-hold on the button for a while after).
 */
export function RepostButton({ kind, id, initial, signedIn, rail = false, small = false, onSignIn, onChange }: {
  kind: "LISTING" | "REEL"; id: string; initial: RepostState; signedIn: boolean;
  /** Drawn as an icon with its count, for the reels side rail. */
  rail?: boolean; small?: boolean;
  /** What to do for someone not signed in (the reels feed opens its own sign-in panel). */
  onSignIn?: () => void;
  onChange?: (s: RepostState) => void;
}) {
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);
  const what = kind === "REEL" ? "reel" : "property";
  const put = (x: RepostState) => { setS(x); onChange?.(x); };

  async function toggle() {
    if (!signedIn) {
      if (onSignIn) return onSignIn();
      return toast.message("Sign in to repost to your followers.", { action: { label: "Sign in", onClick: () => { window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`; } } });
    }
    if (busy) return;
    const before = s, on = !s.mine;
    put({ mine: on, reposts: Math.max(0, s.reposts + (on ? 1 : -1)) }); // shown at once; put back if the server says no
    setBusy(true);
    const r = await repostAction(kind, id, on);
    setBusy(false);
    if (!r.ok) { put(before); toast.error(r.error); return; }
    put(r.state);
    showUndo(on ? `Reposted. Your followers on Housy will see this ${what}.` : "Repost taken back", async () => {
      const u = await repostAction(kind, id, before.mine);
      if (u.ok) put(u.state);
      return u.ok ? { ok: true as const, message: "Undone." } : { ok: false as const, error: u.error };
    });
  }

  const label = `${s.mine ? "Reposted. Take the repost back" : "Repost to your followers"}, ${s.reposts} ${s.reposts === 1 ? "repost" : "reposts"}`;
  if (rail) return (
    <button type="button" className={`rf-act rf-repost${s.mine ? " on" : ""}`} onClick={() => void toggle()} aria-pressed={s.mine} aria-label={label}>
      <span className="rf-ico"><RepostIcon size={26} /></span><span className="rf-n">{short(s.reposts)}</span>
    </button>
  );
  return (
    <button type="button" className={`btn react repost-btn${s.mine ? " on" : ""}${small ? " small" : ""}`} onClick={() => void toggle()} aria-pressed={s.mine} aria-label={label}>
      <RepostIcon /><span>{s.mine ? "Reposted" : "Repost"}{s.reposts ? ` · ${short(s.reposts)}` : ""}</span>
    </button>
  );
}
