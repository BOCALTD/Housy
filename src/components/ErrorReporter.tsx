"use client";

import { useEffect } from "react";

/** Send a crash to the server's error log. At most a few per page load, the same one once. */
const sent = new Set<string>();
export function reportError(e: { message?: string; stack?: string; digest?: string }) {
  try {
    const key = `${e.message}|${(e.stack ?? "").slice(0, 200)}`;
    if (sent.has(key) || sent.size >= 5) return;
    sent.add(key);
    const body = JSON.stringify({ message: String(e.message ?? "").slice(0, 600), stack: String(e.stack ?? "").slice(0, 5000), digest: e.digest ?? "", path: location.pathname });
    const blob = new Blob([body], { type: "application/json" });
    if (!navigator.sendBeacon?.("/api/client-errors", blob)) void fetch("/api/client-errors", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => {});
  } catch { /* reporting must never break the page */ }
}

/** Listens for crashes anywhere on the page and reports them, so a broken page is noticed even if nobody says so. */
export default function ErrorReporter() {
  useEffect(() => {
    const onError = (ev: ErrorEvent) => {
      // Errors from scripts on other sites (ads, chat widgets) arrive without details: nothing useful to report.
      if (!ev.error && (!ev.message || ev.message === "Script error.")) return;
      reportError({ message: ev.error?.message ?? ev.message, stack: ev.error?.stack ?? (ev.filename ? `at ${ev.filename}:${ev.lineno}:${ev.colno}` : "") });
    };
    const onRejection = (ev: PromiseRejectionEvent) => {
      const r = ev.reason as { message?: string; stack?: string } | string | undefined;
      reportError(typeof r === "string" ? { message: r } : { message: r?.message ?? "A background task failed", stack: r?.stack });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => { window.removeEventListener("error", onError); window.removeEventListener("unhandledrejection", onRejection); };
  }, []);
  return null;
}
