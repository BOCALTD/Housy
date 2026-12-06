"use client";

import { useEffect, useState } from "react";

/** The event a Follow button sends when it changes, so counts for the same profile follow along at once. */
export const FOLLOW_EVENT = "housy:follow";
export type FollowChange = { targetId: string; following: boolean };

/** "12 followers" that moves with the Follow button beside it: up on follow, down on unfollow or undo. */
export function FollowCount({ targetId, initial }: { targetId: string; initial: number }) {
  const [n, setN] = useState(initial);
  useEffect(() => { setN(initial); }, [initial]);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<FollowChange>).detail;
      if (d?.targetId === targetId) setN((x) => Math.max(0, x + (d.following ? 1 : -1)));
    };
    window.addEventListener(FOLLOW_EVENT, on);
    return () => window.removeEventListener(FOLLOW_EVENT, on);
  }, [targetId]);
  return <span aria-live="polite"><b>{n}</b> {n === 1 ? "follower" : "followers"}</span>;
}
