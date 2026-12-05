"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AssistantChat } from "./AssistantChat";

/** "Ask Housy": a button on every page that opens the assistant beside the page (full screen on a phone). */
export function AssistantLauncher({ name, workspace, starters }: { name?: string | null; workspace: boolean; starters: string[] }) {
  const path = usePathname() ?? "";
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open]);
  // The button must never sit on top of what someone is trying to tap: it shows its name only at the top of a page, shrinks
  // to a small round button once the page scrolls, and slides out of the way while scrolling down.
  const [compact, setCompact] = useState(false);
  const [away, setAway] = useState(false);
  useEffect(() => {
    let last = window.scrollY, idle: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      const y = window.scrollY;
      setCompact(y > 80);
      if (Math.abs(y - last) > 6) setAway(y > last && y > 80);
      last = y;
      clearTimeout(idle); idle = setTimeout(() => setAway(false), 1400);
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => { window.removeEventListener("scroll", on); clearTimeout(idle); };
  }, [path]);
  // Not on pages that are already the assistant, a chat, or reels (which fill the screen).
  if (/^\/(assistant|app\/assistant|messages|reels|auth)(\/|$)/.test(path)) return null;
  return (
    <>
      <button type="button" className={`ai-fab${open ? " on" : ""}${compact && !open ? " compact" : ""}${away && !open ? " away" : ""}`} aria-expanded={open} aria-controls="ai-panel" aria-label={open ? "Close the assistant" : "Ask Housy"} title="Ask Housy" onClick={() => setOpen((o) => !o)}>
        <span className="ai-fab-orb" aria-hidden="true">✦</span><span>{open ? "Close" : "Ask Housy"}</span>
      </button>
      {open ? (
        <div className="ai-panel" id="ai-panel" role="dialog" aria-label="Housy assistant">
          <div className="ai-panel-head"><strong>✦ Housy assistant</strong><a href="/assistant" className="small">Open full screen</a><button type="button" className="ai-x" aria-label="Close the assistant" onClick={() => setOpen(false)}>×</button></div>
          <AssistantChat workspace={workspace} name={name} starters={starters} compact />
        </div>
      ) : null}
    </>
  );
}
