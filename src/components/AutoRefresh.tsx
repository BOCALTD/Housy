"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Refreshes the page's data every few seconds while the tab is visible (for a payment being confirmed). Nothing else moves. */
export function AutoRefresh({ seconds = 20 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, Math.max(5, seconds) * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}
