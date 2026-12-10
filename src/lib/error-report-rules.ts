import { createHash } from "node:crypto";

/**
 * Shaping crash reports before they are stored: no query strings (they can hold reset tokens or searches), no email
 * addresses, a bounded size, ids in addresses folded so one broken page is one report, and a plain device and browser name.
 */
export const MAX_MESSAGE = 500;
export const MAX_STACK = 4000;

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const TOKENISH = /\b[A-Za-z0-9_-]{32,}\b/g;

/** Safe text: emails and long token-like strings blanked, trimmed to a length. */
export function cleanText(s: unknown, max: number): string {
  return String(s ?? "").replace(EMAIL, "[email]").replace(TOKENISH, "[token]").replace(/\s+\n/g, "\n").trim().slice(0, max);
}

/** The page's path only, with ids folded: /properties/PROP-AB12CD → /properties/:ref, /agents/<uuid> → /agents/:id. */
export function cleanPath(raw: unknown): string {
  let p = String(raw ?? "");
  try { if (/^https?:\/\//i.test(p)) p = new URL(p).pathname; } catch { p = ""; }
  p = p.split(/[?#]/)[0].slice(0, 300);
  if (!p.startsWith("/")) return "";
  return p
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\b[A-Z]{2,6}-[A-Z0-9]{4,10}\b/g, ":ref")
    .replace(/\/\d+(?=\/|$)/g, "/:n")
    .replace(/\/[A-Za-z0-9_-]{24,}(?=\/|$)/g, "/:token");
}

export function deviceOf(ua: string): string {
  const u = ua || "";
  if (/iPad|Tablet|(Android(?!.*Mobile))/i.test(u)) return "Tablet";
  if (/Mobi|iPhone|Android/i.test(u)) return "Phone";
  return u ? "Computer" : "";
}

export function browserOf(ua: string): string {
  const u = ua || "";
  const os = /iPhone|iPad|iPod/.test(u) ? "iOS" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS X|Macintosh/.test(u) ? "Mac" : /Linux/.test(u) ? "Linux" : "";
  const name = /Edg\//.test(u) ? "Edge" : /OPR\/|Opera/.test(u) ? "Opera" : /SamsungBrowser/.test(u) ? "Samsung Internet" : /CriOS|Chrome\//.test(u) ? "Chrome" : /FxiOS|Firefox\//.test(u) ? "Firefox" : /Safari\//.test(u) ? "Safari" : "";
  return [name, os && `on ${os}`].filter(Boolean).join(" ");
}

/** Errors that are noise, not Housy's fault: browser extensions, cancelled loads, a closed tab mid-request. */
export function ignorable(message: string, stack = ""): boolean {
  const m = `${message}\n${stack}`;
  return /ResizeObserver loop|chrome-extension:\/\/|moz-extension:\/\/|safari-(web-)?extension:\/\/|AbortError|The user aborted a request|NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR_FALLBACK|Load failed$|^Script error\.?$|Failed to fetch dynamically imported module|_rsc=.*access control checks/i.test(m);
}

/** The first stack line that points into the app, without line and column (they change with every build). */
function firstFrame(stack: string): string {
  const line = stack.split("\n").map((l) => l.trim()).find((l) => /^at |@/.test(l) && !/node_modules|node:internal/.test(l)) ?? "";
  return line.replace(/:\d+:\d+\)?$/, "").replace(/\?[^ )]*/g, "").replace(/https?:\/\/[^/ ]+/g, "").slice(0, 200);
}

/** One report per kind of failure on one page: numbers in the message folded, ids in the path folded. */
export function fingerprint(source: string, message: string, stack: string, path: string): string {
  const msg = message.replace(/\d+/g, "N").replace(/["'`][^"'`]{0,80}["'`]/g, "'…'").slice(0, 200);
  return createHash("sha256").update([source, msg, firstFrame(stack), path].join("|")).digest("hex").slice(0, 40);
}
