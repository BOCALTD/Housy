"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { toast } from "@/components/toast";
import { toggleFollow } from "@/app/me/actions";
import { undoAction } from "@/app/undo-actions";
import { showUndo } from "./Toasts";
import { FOLLOW_EVENT, type FollowChange } from "./FollowCount";

/**
 * Follow an agent, company or developer without leaving the spot: the button changes at once, the server catches up behind
 * it, and a message offers Undo. If the server says no, the button goes back and says why. Nothing reloads or jumps.
 */
export function FollowButton({ kind, targetId, following: initial, signedIn, name, onChange }: {
  kind: "AGENT" | "COMPANY" | "DEVELOPER"; targetId: string; following: boolean; signedIn: boolean; name?: string; onChange?: (following: boolean) => void;
}) {
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const [pending, start] = useTransition();
  const onRef = useRef(initial);
  const set = (v: boolean) => {
    // Tell any follower count for this profile to move with the button (only when it really changes).
    if (onRef.current !== v) window.dispatchEvent(new CustomEvent<FollowChange>(FOLLOW_EVENT, { detail: { targetId, following: v } }));
    onRef.current = v;
    setOn(v);
    onChange?.(v);
  };
  const click = () => {
    if (!signedIn) { router.push(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`); return; }
    const next = !on;
    set(next);
    start(async () => {
      const r = await toggleFollow(kind, targetId, next).catch(() => ({ ok: false as const, error: "That did not go through. Check your connection and try again." }));
      if (!r.ok) { set(!next); toast.error(r.error); return; }
      const msg = next ? `You are now following${name ? ` ${name}` : ""}.` : `You stopped following${name ? ` ${name}` : ""}.`;
      if (r.undo) showUndo(msg, () => undoAction(r.undo!), () => set(!next)); else toast.success(msg);
    });
  };
  return (
    <button type="button" className={`btn${on ? " is-following" : " follow"}`} aria-pressed={on} onClick={() => { if (!pending) click(); }}
      aria-label={on ? `Following${name ? ` ${name}` : ""}. Tap to stop following` : `Follow${name ? ` ${name}` : ""}`}>
      {on ? "Following ✓" : "＋ Follow"}
    </button>
  );
}
