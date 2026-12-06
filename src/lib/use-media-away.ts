"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

/**
 * Reels, songs and previews stop when the person leaves: on leaving the page every video and song from `media()` is
 * stopped (some browsers, Safari above all, otherwise keep a song playing after its page is gone), and while the tab is
 * hidden (another tab, the window minimised, the phone locked) whatever was playing is paused, then resumed on return.
 */
export function useMediaAway(media: () => (HTMLMediaElement | null | undefined)[]) {
  const get = useRef(media);
  get.current = media;
  // The elements as of the last render: by the time the page is leaving, React may already have let go of its references.
  const last = useRef<HTMLMediaElement[]>([]);
  useEffect(() => { last.current = get.current().filter((m): m is HTMLMediaElement => !!m); });
  useEffect(() => {
    let paused: HTMLMediaElement[] = [];
    const vis = () => {
      if (document.hidden) {
        paused = get.current().filter((m): m is HTMLMediaElement => !!m && !m.paused);
        // Videos first: a song kept in step with its video follows the video's pause.
        for (const m of [...paused].sort((a) => (a.tagName === "VIDEO" ? -1 : 1))) m.pause();
      } else {
        // Resume what was playing; a song in step with a video restarts from the video's own play.
        const vids = paused.filter((m) => m.tagName === "VIDEO" && m.isConnected);
        for (const m of vids.length ? vids : paused.filter((m) => m.isConnected)) void m.play().catch(() => {});
        paused = [];
      }
    };
    const hide = () => { for (const m of get.current()) m?.pause(); };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("pagehide", hide);
    return () => { document.removeEventListener("visibilitychange", vis); window.removeEventListener("pagehide", hide); };
  }, []);
  // Leaving the page (the component goes): stop everything while the elements are still reachable.
  useLayoutEffect(() => () => { for (const m of new Set([...last.current, ...get.current()])) { try { m?.pause(); } catch { /* already gone */ } } }, []);
}
