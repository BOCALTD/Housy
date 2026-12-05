"use client";
import { useEffect, useState } from "react";

/**
 * A round button that takes the person back to the top. It shows when they scroll back up a long page (when they are
 * looking for it) and fades a few seconds after they stop, so it never sits for long over a link or button.
 */
export function BackToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let last = window.scrollY, idle: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      const y = window.scrollY;
      if (y < 700) setShow(false);
      else if (y < last - 4) setShow(true);
      else if (y > last + 4) setShow(false);
      last = y;
      clearTimeout(idle); idle = setTimeout(() => setShow(false), 3000);
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => { window.removeEventListener("scroll", on); clearTimeout(idle); };
  }, []);
  return (
    <button type="button" className={`to-top${show ? " show" : ""}`} aria-label="Back to top" tabIndex={show ? 0 : -1} aria-hidden={show ? undefined : true}
      onClick={() => window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
    </button>
  );
}
