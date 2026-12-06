"use client";

import { useLayoutEffect, useRef, useState } from "react";

/**
 * Keeps a long list (or table) short: the first `limit` rows show, and the control under the list shows the next batch
 * ("Show 10 more notices") and, once opened, "Show less". The rows past the limit arrive marked hidden from the server,
 * so the page never flashes the full list. A quick-filter search above the list looks through every row, shown or not.
 */
export function Fold({ total, limit, noun, children }: { total: number; limit: number; noun: string; children: React.ReactNode }) {
  const [shown, setShown] = useState(limit);
  const box = useRef<HTMLDivElement>(null);
  const step = Math.max(limit, 10);
  useLayoutEffect(() => {
    const rows = box.current?.querySelectorAll<HTMLElement>(":scope > ul > li, :scope > ol > li, :scope tbody > tr");
    rows?.forEach((r, i) => r.toggleAttribute("data-fold-hidden", i >= shown));
  }, [shown, total]);
  const more = Math.min(step, total - shown);
  const less = () => {
    setShown(limit);
    const top = box.current?.getBoundingClientRect().top ?? 0;
    if (top < 0) box.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  return (
    <div ref={box} className="fold">
      {children}
      {total > limit ? (
        <div className="fold-ctl">
          {more > 0 ? <button type="button" className="fold-btn" onClick={() => setShown((n) => Math.min(total, n + step))}>Show {more} {noun}</button> : null}
          {shown > limit ? <button type="button" className="fold-btn quiet" onClick={less}>Show less</button> : null}
          <span className="sr-only" aria-live="polite">{`Showing ${Math.min(shown, total)} of ${total}`}</span>
        </div>
      ) : null}
    </div>
  );
}
