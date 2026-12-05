"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useLayoutEffect, useEffect } from "react";

/**
 * Doing something on a page (follow, save, mark as read, approve…) runs a form action that comes back to the same page with
 * a message. The app would then jump to the top, losing the person's place. This keeps them where they were: the scroll
 * position is noted when a form is sent and put back when the same page returns. A form that should open at the top
 * (moving to another page, a wizard step) is unaffected because the page changes; data-keep-scroll="off" opts a form out.
 */
let saved: { path: string; y: number; at: number } | null = null;

export function KeepScroll() {
  const path = usePathname();
  const params = useSearchParams();
  useEffect(() => {
    const onSubmit = (e: Event) => {
      const f = e.target as HTMLFormElement | null;
      // A search form (method="get") opens results; only action forms come back to the same spot.
      if (!f || f.dataset.keepScroll === "off" || (f.getAttribute("method") || "").toLowerCase() === "get") { saved = null; return; }
      saved = { path: window.location.pathname, y: window.scrollY, at: Date.now() };
    };
    document.addEventListener("submit", onSubmit, true);
    return () => document.removeEventListener("submit", onSubmit, true);
  }, []);
  useLayoutEffect(() => {
    const s = saved;
    if (!s) return;
    if (s.path !== path || Date.now() - s.at > 30_000) { if (s.path !== path) saved = null; return; }
    const put = () => { if (Math.abs(window.scrollY - s.y) > 2) window.scrollTo({ top: s.y, behavior: "instant" as ScrollBehavior }); };
    put();
    const r1 = requestAnimationFrame(() => { put(); requestAnimationFrame(put); });
    const t = setTimeout(() => { put(); }, 120);
    const done = setTimeout(() => { if (saved === s) saved = null; }, 1500);
    return () => { cancelAnimationFrame(r1); clearTimeout(t); clearTimeout(done); };
  }, [path, params]);
  return null;
}
