/**
 * Opens the running app on emulated desktop, iPhone, Android and tablet profiles and checks what a
 * person on a small screen would trip over: sideways scrolling, text fields small enough to make
 * iOS zoom the page, touch targets that are too small, unreadably small text, missing labels and
 * script errors. Screenshots of the key pages are saved for review.
 *
 * Usage: SESSION_OUT="<output of smoke-session.ts>" tsx scripts/device-check.ts
 * Set DEVICE_STRICT=true to exit with an error when any check fails.
 *
 * Honest limit: this is the WebKit and Chromium engines with phone-sized screens, touch input and
 * phone user agents. It is close to, but not the same as, real iOS Safari or real Android hardware.
 */
import { chromium, firefox, webkit, devices, type Browser, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const STRICT = process.env.DEVICE_STRICT === "true";
const OUT = "device-report";

// "every" profiles open every signed-in page; the others open the public pages and one page of each main kind (the screenshot list),
// which keeps the whole check inside the CI time limit as the app grows.
const PROFILES: { name: string; device: string; engine: "chromium" | "webkit" | "firefox"; shots: boolean; every: boolean }[] = [
  { name: "Desktop Chrome", device: "Desktop Chrome", engine: "chromium", shots: true, every: true },
  { name: "Pixel 7 (Android)", device: "Pixel 7", engine: "chromium", shots: true, every: true },
  { name: "iPhone SE (small iPhone)", device: "iPhone SE", engine: "webkit", shots: true, every: false },
  { name: "Desktop Safari", device: "Desktop Safari", engine: "webkit", shots: false, every: false },
  { name: "iPhone 14 Pro Max (large iPhone)", device: "iPhone 14 Pro Max", engine: "webkit", shots: false, every: false },
  { name: "Galaxy S9+ (small Android)", device: "Galaxy S9+", engine: "chromium", shots: false, every: false },
  { name: "iPad (tablet)", device: "iPad (gen 7)", engine: "webkit", shots: false, every: false },
  { name: "Desktop Firefox", device: "Desktop Firefox", engine: "firefox", shots: false, every: false },
];
// Stop opening new pages after this many minutes, so the report is still written and published.
const DEADLINE = Date.now() + Number(process.env.DEVICE_BUDGET_MIN ?? 45) * 60_000;
let stoppedEarly = false;

// Screenshots are only for the report. A slow capture (font loading in CI) is not a compatibility finding.
async function shot(page: import("@playwright/test").Page, opts: Parameters<import("@playwright/test").Page["screenshot"]>[0]) {
  try { await page.screenshot({ ...opts, animations: "disabled", timeout: 15000 }); } catch { /* best effort */ }
}

// Pages that get a screenshot on the profiles that take them.
const SHOT_PATTERNS = ["/properties/:id?shared=1", "/", "/?intro=1", "/reels", "/reels/new", "/admin/music", "/market", "/market/:id", "/field", "/app/reports/accounting", "/pricing", "/join", "/join?as=personal", "/join?as=agent", "/join?as=company", "/login?as=company", "/admin/sign-in-locks", "/app/bookings/route", "/app/setup", "/login", "/me/privacy", "/admin/companies/:id", "/admin/reference", "/trust", "/app/bookings", "/app/bookings/:id", "/me/inspections/:id", "/admin/cases/:id", "/calculators", "/compare", "/browse", "/browse/buy", "/properties/:id", "/faq", "/how-it-works", "/reviews", "/safety", "/about", "/app/verification", "/me/verification", "/admin/kyc", "/app", "/app/assets", "/app/maintenance", "/app/inventory", "/app/inspections", "/app/compliance", "/app/assets/:id", "/app/leases/:id", "/app/maintenance/:id", "/app/handover-inventory/:id", "/app/portals", "/portal", "/portal/owner/:id", "/portal/vendor/:id", "/portal/vendor/:id/jobs/:id", "/portal/provider/:id", "/offline", "/map", "/app/map", "/me", "/admin", "/app/crm", "/app/deals", "/app/projects/:id", "/app/valuations/:id", "/app/team", "/app/settings", "/app/reports", "/app/analytics", "/app/files", "/app/correspondence", "/flatmates", "/flatmates/profile", "/flatmates/matches", "/flatmates/requests", "/flatmates/p/:id", "/messages/:id", "/app/crm/files", "/app/crm/files/:id", "/app/artisans", "/me/artisans", "/admin/blog", "/me/settings"];

interface Issue { kind: string; page: string; profile: string; detail: string; items: string[] }
const issues: Issue[] = [];

const pattern = (p: string) => p.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}/g, "/:id").replace(/\/(PROP|prop|INS|TS)-[A-Z0-9]+/g, "/:id").replace(/^\/market\/[a-z0-9-]+$/, "/market/:id");

async function inspect(page: Page, touch: boolean) {
  return page.evaluate((isTouch) => {
    const vw = window.innerWidth;
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (!(r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none")) return false;
      // Inside a closed fold (other than its own summary) the person cannot see or touch it.
      for (let d = el.closest("details"); d; d = d.parentElement?.closest("details") ?? null) {
        const sum = d.querySelector(":scope > summary");
        if (!(d as HTMLDetailsElement).open && !(sum && sum.contains(el))) return false;
      }
      return true;
    };
    const scrollsSideways = (el: Element | null) => {
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        const o = getComputedStyle(e).overflowX;
        if ((o === "auto" || o === "scroll") && e.scrollWidth > e.clientWidth) return true;
        if (o === "auto" || o === "scroll" || o === "hidden") return true;
      }
      return false;
    };
    const label = (el: Element) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""} "${(el.textContent ?? "").trim().slice(0, 30)}"`;
    const out: Record<string, unknown> = {};
    const doc = document.documentElement;
    out.overflow = doc.scrollWidth - doc.clientWidth;
    const wide: string[] = [];
    if (doc.scrollWidth > doc.clientWidth + 1) {
      for (const el of Array.from(document.querySelectorAll("*"))) {
        const r = el.getBoundingClientRect();
        if (r.right > vw + 1 || (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && getComputedStyle(el).overflowX === "visible" && el !== doc)) {
          const box = scrollsSideways(el.parentElement);
          if (box) continue;
          wide.push(`${label(el)} right=${Math.round(r.right)} w=${Math.round(r.width)} parent=${label(el.parentElement as Element).slice(0, 40)} ${box ? "(inside a scroll box)" : "(NOT in a scroll box)"}`);
        }
        if (wide.length >= 12) break;
      }
    }
    out.wide = wide;
    const viewport = document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "";
    out.viewport = viewport;
    const smallFields: string[] = [];
    const unlabelled: string[] = [];
    for (const el of Array.from(document.querySelectorAll("input, select, textarea"))) {
      const input = el as HTMLInputElement;
      if (["hidden", "checkbox", "radio", "file", "submit"].includes(input.type) || !visible(el)) continue;
      if (parseFloat(getComputedStyle(el).fontSize) < 16) smallFields.push(label(el));
      const hasLabel = (input.labels && input.labels.length > 0) || el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.closest("label");
      if (!hasLabel) unlabelled.push(`${label(el)} name=${input.name}`);
    }
    out.smallFields = smallFields;
    out.unlabelled = unlabelled;
    const tiny: string[] = [];
    if (isTouch) {
      for (const el of Array.from(document.querySelectorAll("a, button, input, select, textarea, summary, [role=button]"))) {
        const t = (el as HTMLInputElement).type;
        if (t === "hidden" || !visible(el)) continue;
        const s = getComputedStyle(el);
        if (el.tagName === "A" && s.display === "inline") continue; // links inside a sentence
        const holder = (t === "checkbox" || t === "radio") ? (el.closest("label") ?? el) : el;
        const r = holder.getBoundingClientRect();
        if (r.height < 44 || (r.width < 44 && el.tagName !== "A" && (el.textContent ?? "").trim().length < 4)) tiny.push(`${label(el)} type=${t} name=${(el as HTMLInputElement).name ?? ""} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    out.tiny = tiny;
    let small = 0;
    const smallItems: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let lowest = 99;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !(n.textContent ?? "").trim() || !visible(el)) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 12) { small += 1; lowest = Math.min(lowest, fs); if (smallItems.length < 6) smallItems.push(`${label(el)} ${fs}px`); }
    }
    out.smallText = small;
    out.smallItems = smallItems;
    // Squeezed text: a few words forced into a sliver, one or two letters per line (a layout column too narrow for them).
    const squeezed: string[] = [];
    const seen = new Set<Element>();
    const w2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w2.nextNode(); n && squeezed.length < 6; n = w2.nextNode()) {
      const el = n.parentElement;
      const text = (n.textContent ?? "").trim();
      if (!el || seen.has(el) || text.length < 8 || !visible(el)) continue;
      seen.add(el);
      // Text clipped out of sight on purpose (headings kept for screen readers, "sr-only" labels) is not on screen.
      let clipped = false;
      for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) {
        const cs = getComputedStyle(a), ar = a.getBoundingClientRect();
        if ((cs.clip && cs.clip !== "auto") || (cs.clipPath && cs.clipPath !== "none") || (ar.width <= 2 && cs.overflow === "hidden")) { clipped = true; break; }
      }
      if (clipped) continue;
      const r = el.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.4;
      if (r.width > 0 && r.width < 48 && r.height > line * 4) squeezed.push(`${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    out.squeezed = squeezed;
    out.lowest = lowest;
    out.noAlt = Array.from(document.querySelectorAll("img:not([alt])")).filter(visible).length;
    // Accessibility: language, one main heading, a main landmark, names for every control, no repeated ids, and a way past the menu.
    out.lang = document.documentElement.getAttribute("lang") ?? "";
    out.h1 = Array.from(document.querySelectorAll("h1")).filter(visible).length;
    out.hasMain = !!document.querySelector("main");
    const name = (el: Element) => (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title") || (el.textContent ?? "").trim() || (el.querySelector("img[alt]:not([alt=''])") ? "x" : ""));
    out.unnamed = Array.from(document.querySelectorAll("a[href], button, [role=button]")).filter(visible).filter((el) => !name(el)).slice(0, 8).map(label);
    const ids = new Map<string, number>();
    for (const el of Array.from(document.querySelectorAll("[id]"))) ids.set(el.id, (ids.get(el.id) ?? 0) + 1);
    out.dupIds = Array.from(ids).filter(([, n]) => n > 1).map(([id]) => id).slice(0, 8);
    out.positiveTabindex = Array.from(document.querySelectorAll("[tabindex]")).filter((el) => Number(el.getAttribute("tabindex")) > 0).length;
    const skip = document.querySelector("a.skip-link");
    out.skipLink = !!skip && skip.getAttribute("href") === "#main" && !!document.getElementById("main");
    return out as { lang: string; h1: number; hasMain: boolean; unnamed: string[]; dupIds: string[]; positiveTabindex: number; skipLink: boolean; overflow: number; wide: string[]; viewport: string; smallFields: string[]; unlabelled: string[]; tiny: string[]; smallText: number; smallItems: string[]; lowest: number; noAlt: number; squeezed: string[] };
  }, touch);
}

async function main() {
  const sessionOut = process.env.SESSION_OUT ?? execFileSync("npx", ["tsx", "scripts/smoke-session.ts"], { encoding: "utf8" });
  const lines = sessionOut.trim().split("\n");
  const token = lines[0];
  const seekerToken = lines[2];
  const platformToken = lines[3];
  const tokenFor = (p: string) => (p.startsWith("/me") || p.startsWith("/flatmates") || p.startsWith("/portal") || p.startsWith("/directory") || p.startsWith("/messages") || p.startsWith("/referrals") || p.startsWith("/rewards") || p.startsWith("/vacancies") || p.startsWith("/feedback") || p.startsWith("/reviews") || p.startsWith("/verification/") ? seekerToken : p.startsWith("/admin") ? platformToken : token);
  const all = lines.slice(4).filter((p) => !p.endsWith(".csv") && !p.includes("/statement") && !p.endsWith("/calendar"));
  const seen = new Set<string>();
  const signedIn: string[] = [];
  for (const p of all) {
    const pat = pattern(p);
    if (seen.has(pat)) continue;
    seen.add(pat);
    signedIn.push(p);
  }
  const landing = await (await fetch(`${BASE}/`)).text();
  const prop = landing.match(/properties\/PROP-[A-Z0-9]+/)?.[0];
  const marketCity = (await (await fetch(`${BASE}/market`)).text()).match(/href="(\/market\/[a-z0-9-]+)"/)?.[1];
  const publicPages = ["/", "/?intro=1", "/pricing", "/login", "/login?as=agent", "/login?as=company", "/forgot", "/support", "/join", "/join?as=personal", "/join?as=agent", "/join?as=company", "/trust", "/calculators", "/calculators?tab=develop", "/compare", "/browse", "/browse/buy", "/browse/rent?minBeds=1&amenity=SECURITY", "/browse/land", "/faq", "/how-it-works", "/about", "/safety", "/reviews", "/offline", "/market", "/field", "/reels", "/blog", "/legal", "/legal/terms", "/legal/privacy", "/legal/delete-account", "/artisans", "/directory?kind=agents", "/assistant", "/verification-partners", "/verification/check", "/verification/check?ref=NOT-A-REF", ...(marketCity ? [marketCity] : []), ...(prop ? [`/${prop}`] : [])];
  // A visitor with no account who opened a shared property: the sign-up invitation and the locked photos.
  const guestPages = prop ? [`/${prop}?shared=1`] : [];
  const pages = [...publicPages.map((p) => ({ p, auth: false, guest: false })), ...guestPages.map((p) => ({ p, auth: false, guest: true })), ...signedIn.map((p) => ({ p, auth: true, guest: false }))];
  mkdirSync(`${OUT}/screens`, { recursive: true });

  const browsers: Record<string, Browser> = { chromium: await chromium.launch(), webkit: await webkit.launch(), firefox: await firefox.launch() };
  const rows: string[] = new Array(PROFILES.length).fill("");
  // Profiles run three at a time: one after another the check outgrew the CI time limit.
  const runProfile = async (prof: (typeof PROFILES)[number], index: number) => {
    const d = devices[prof.device];
    const context = await browsers[prof.engine].newContext({ ...d, reducedMotion: "reduce" });
    // tsx adds a __name helper to functions it compiles; the browser page does not have it.
    await context.addInitScript("window.__name = (f) => f;");
    await context.addCookies([{ name: "sid", value: token, domain: "localhost", path: "/" }, { name: "cookie_choice", value: "essential", domain: "localhost", path: "/" }]);
    const touch = !!d.hasTouch;
    let pageCount = 0;
    let signedInAs = token;
    for (const { p, auth, guest } of pages) {
      if (!prof.every && auth && !SHOT_PATTERNS.includes(pattern(p))) continue;
      if (Date.now() > DEADLINE) { stoppedEarly = true; break; }
      const wanted = guest ? "" : auth ? tokenFor(p) : token;
      if (wanted !== signedInAs) {
        await context.clearCookies();
        await context.addCookies([{ name: "cookie_choice", value: "essential", domain: "localhost", path: "/" }]);
        if (wanted) await context.addCookies([{ name: "sid", value: wanted, domain: "localhost", path: "/" }]);
        signedInAs = wanted;
      }
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      const add = (kind: string, detail: string, items: string[] = []) => issues.push({ kind, page: p, profile: prof.name, detail, items });
      try {
        const res = await page.goto(`${BASE}${p}`, { waitUntil: "load", timeout: 30000 });
        // Map tiles keep the network busy; wait a short while for quiet rather than the full page timeout.
        await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => undefined);
        if (!res || res.status() >= 400) add("http", `status ${res?.status()}`);
        if (!auth || p.startsWith("/app") || p.startsWith("/me") || p.startsWith("/directory") || p.startsWith("/flatmates") || p.startsWith("/messages") || p.startsWith("/referrals") || p.startsWith("/rewards") || p.startsWith("/vacancies") || p.startsWith("/feedback") || p.startsWith("/reviews") || p.startsWith("/reels") || p.startsWith("/awards") || p.startsWith("/completed") || p.startsWith("/admin") || p.startsWith("/portal")) {
          const r = await inspect(page, touch);
          if (!/width=device-width/.test(r.viewport)) add("viewport", `viewport meta is "${r.viewport}"`);
          if (r.overflow > 1) add("sideways-scroll", `page is ${r.overflow}px wider than the screen`, r.wide);
          if (touch && r.smallFields.length) add("small-input-text", `${r.smallFields.length} field(s) under 16px`, r.smallFields);
          if (touch && r.tiny.length) add("small-touch-target", `${r.tiny.length} control(s) under 44px`, r.tiny);
          if (r.squeezed.length) add("squeezed-text", `${r.squeezed.length} piece(s) of text squeezed to a letter or two per line`, r.squeezed);
          if (r.smallText) add("small-text", `${r.smallText} text run(s) under 12px (smallest ${r.lowest}px)`, r.smallItems);
          if (r.unlabelled.length) add("unlabelled-field", `${r.unlabelled.length} field(s)`, r.unlabelled);
          if (r.noAlt) add("image-no-alt", `${r.noAlt} image(s) without alt text`);
          if (!r.lang) add("no-language", "the page does not say what language it is in");
          if (r.h1 !== 1) add("main-heading", `${r.h1} main headings (expected 1)`);
          if (!r.hasMain) add("no-main-landmark", "no main region");
          if (r.unnamed.length) add("unnamed-control", `${r.unnamed.length} link(s) or button(s) with no name`, r.unnamed);
          if (r.dupIds.length) add("duplicate-id", `${r.dupIds.length} repeated id(s)`, r.dupIds);
          if (r.positiveTabindex) add("tab-order-forced", `${r.positiveTabindex} control(s) force the tab order`);
          if (!r.skipLink) add("no-skip-link", "no working skip-to-content link");
          if (!touch && prof.engine === "chromium") {
            // Keyboard: Tab through the page. The first stop is the skip link, every stop is visibly marked, and focus never gets stuck.
            const stops: { tag: string; text: string; marked: boolean; first?: boolean }[] = [];
            await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            for (let k = 0; k < 30; k++) {
              await page.keyboard.press("Tab");
              stops.push(await page.evaluate(() => {
                const el = document.activeElement as HTMLElement | null;
                if (!el || el === document.body) return { tag: "body", text: "", marked: true };
                const s = getComputedStyle(el);
                // A date field has inner parts (month, day, year and the calendar button); the last stop reports the field itself without focus-visible. Not a real gap.
                const inner = el instanceof HTMLInputElement && ["date", "time", "datetime-local", "month", "week"].includes(el.type);
                const marked = inner || (parseFloat(s.outlineWidth) > 0 && s.outlineStyle !== "none") || (s.boxShadow !== "none" && s.boxShadow !== "");
                const what = el instanceof HTMLInputElement ? ` type=${el.type} name=${el.name}` : "";
                return { tag: el.tagName.toLowerCase() + what, text: (el.textContent ?? el.getAttribute("aria-label") ?? "").trim().slice(0, 30), marked, first: el.classList.contains("skip-link") || !!el.closest('[aria-modal="true"], dialog[open]') };
              }));
            }
            // An open modal window (the "leave your account?" question) keeps focus inside it on purpose, until it is answered;
            // it puts focus on its own button when it opens, so the page's skip link is not the first stop then.
            const modal = await page.evaluate(() => !!document.querySelector("dialog[open]:modal, [aria-modal=\"true\"]"));
            if (!modal && !stops[0]?.first) add("keyboard-first-stop", `the first Tab stop is "${stops[0]?.text}", not the skip link`);
            const unmarked = stops.filter((x) => !x.marked && x.tag !== "body");
            if (unmarked.length) add("keyboard-focus-hidden", `${unmarked.length} Tab stop(s) show no focus mark`, unmarked.slice(0, 6).map((x) => `${x.tag} "${x.text}"`));
            const distinct = new Set(stops.map((x) => `${x.tag}:${x.text}`)).size;
            if (!modal && stops.length >= 10 && distinct < 4) add("keyboard-trap", `focus visited only ${distinct} different controls in ${stops.length} presses`);
          }
          if (!touch && prof.engine === "chromium") {
            // Reduced motion: when the person asks for less movement, nothing may keep animating.
            await page.emulateMedia({ reducedMotion: "reduce" });
            const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && ((a.effect?.getComputedTiming().iterations ?? 1) === Infinity || (a.effect?.getComputedTiming().duration as number) > 50)).length);
            await page.emulateMedia({ reducedMotion: "no-preference" });
            if (moving) add("ignores-reduced-motion", `${moving} animation(s) still run when the person asked for less motion`);
          }
        }
        for (const e of errors.slice(0, 3)) add("script-error", e.slice(0, 200));
        const wantShot = prof.shots && (SHOT_PATTERNS.includes(pattern(p)) || issues.some((i) => i.page === p && i.profile === prof.name && i.kind === "sideways-scroll"));
        if (wantShot && prof.engine === "webkit") {
          // Full-page captures of tall pages come out black in WebKit, so take screen-sized tiles instead.
          const vh = page.viewportSize()!.height;
          for (let t = 0; t < 3; t += 1) {
            await page.evaluate((y) => window.scrollTo(0, y), t * vh);
            await shot(page, { path: `${OUT}/screens/${prof.device.replace(/\W+/g, "_")}__${pattern(p).replace(/\W+/g, "_") || "home"}__${t}.png` });
          }
        } else if (wantShot) {
          // The keyboard check scrolls the page; start the full-page picture from the top so sticky bars sit where a person sees them.
          // Scroll through the page first so lazily loaded photographs are in the picture, then start from the top.
          await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += window.innerHeight) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } });
          await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => undefined);
          await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo({ top: 0, behavior: "instant" }); });
          await shot(page, { path: `${OUT}/screens/${prof.device.replace(/\W+/g, "_")}__${pattern(p).replace(/\W+/g, "_") || "home"}.jpg`, type: "jpeg", quality: 55, fullPage: true });
        }
        // The share sheet: it opens, fits the screen, and every choice in it is big enough to tap.
        if (prof.shots && guest) {
          // A first-time visitor is shown the property verification notice after a moment; close it, as a person would.
          await page.waitForTimeout(1500);
          const notice = page.locator('[aria-modal="true"] .close').first();
          if (await notice.isVisible()) {
            await page.keyboard.press("Escape");
            if (await notice.isVisible()) await notice.click({ force: true, timeout: 5000 }).catch(() => undefined);
            await notice.waitFor({ state: "hidden", timeout: 3000 }).catch(() => undefined);
          }
          const btn = page.locator(".share-btn").first();
          if (await btn.isVisible()) {
            await btn.click();
            const sheet = page.locator("dialog.share-sheet[open]");
            const opened = await sheet.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false);
            if (!opened) add("share-sheet", "the share sheet did not open");
            else {
              const small = await sheet.evaluate((d: Element, isTouch: boolean) => Array.from(d.querySelectorAll<HTMLElement>("a, button, summary, input")).filter((el) => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && isTouch && r.height < 43.5;
              }).map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 30)}"`), touch);
              if (small.length) add("small-touch-target", `${small.length} control(s) in the share sheet under 44px`, small);
              const wide = await sheet.evaluate((d: Element) => d.getBoundingClientRect().right - window.innerWidth);
              if (wide > 1) add("sideways-scroll", `the share sheet is ${Math.round(wide)}px wider than the screen`);
              await shot(page, { path: `${OUT}/screens/${prof.device.replace(/\W+/g, "_")}__share_sheet.png` });
              await page.keyboard.press("Escape");
            }
          } else add("share-sheet", "no share button on a shared property");
        }
        // The side menu as a drawer: open it on phones and tablets and photograph it.
        if (prof.shots && touch && pattern(p) === "/app") {
          const opener = page.locator(".shell-open");
          if (await opener.isVisible()) {
            await opener.click();
            // Several devices run at once, so give the drawer's slide-in time before deciding it did not open.
            const opened = await page.locator(".shell-side").waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false);
            if (!opened) add("drawer", "the side menu did not open");
            await shot(page, { path: `${OUT}/screens/${prof.device.replace(/\W+/g, "_")}__app_drawer.png` });
            await page.keyboard.press("Escape");
          }
        }
      } catch (e) {
        add("load-failed", String(e).slice(0, 200));
      }
      await page.close();
      pageCount += 1;
    }
    rows[index] = `| ${prof.name} | ${d.viewport.width}x${d.viewport.height} | ${pageCount} | ${issues.filter((i) => i.profile === prof.name).length} |`;
    await context.close();
  };
  let next = 0;
  await Promise.all(Array.from({ length: Number(process.env.DEVICE_PARALLEL ?? 3) }, async () => {
    while (next < PROFILES.length) { const k = next; next += 1; await runProfile(PROFILES[k], k); }
  }));
  await Promise.all(Object.values(browsers).map((b) => b.close()));

  // Group by kind, then by the element that has the problem, with the pages and profiles it appears on.
  const byKind = new Map<string, Map<string, { pages: Set<string>; profiles: Set<string> }>>();
  for (const i of issues) {
    const kinds = byKind.get(i.kind) ?? new Map();
    byKind.set(i.kind, kinds);
    const keys = i.items.length ? i.items : [i.detail];
    for (const raw of keys) {
      const key = raw.replace(/\d+(\.\d+)?x\d+(\.\d+)?/g, "WxH").replace(/right=\d+ w=\d+/, "").replace(/(\d+(\.\d+)?)px/, "Npx").slice(0, 160);
      const g = kinds.get(key) ?? { pages: new Set<string>(), profiles: new Set<string>() };
      g.pages.add(pattern(i.page)); g.profiles.add(i.profile.split(" (")[0]);
      kinds.set(key, g);
    }
  }
  const md = [
    "## Device check", "", `${pages.length} pages on ${PROFILES.length} profiles.${stoppedEarly ? " Stopped early at the time limit: some pages were not opened on some profiles." : ""}`, "",
    "| Profile | Screen | Pages | Problems |", "|---|---|---|---|", ...rows, "",
    ...[...byKind].flatMap(([kind, m]) => [
      `### ${kind} (${m.size} distinct)`, "",
      ...[...m].sort((a, b) => b[1].pages.size - a[1].pages.size).slice(0, 40).map(([k, g]) => `- ${k} | ${g.pages.size} page(s): ${[...g.pages].slice(0, 8).join(", ")} | ${[...g.profiles].join(", ")}`), "",
    ]),
  ].join("\n");
  writeFileSync(`${OUT}/report.md`, md);
  writeFileSync(`${OUT}/issues.json`, JSON.stringify(issues, null, 1));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.slice(0, 900000));
  console.log(md.split("\n").slice(0, 60).join("\n"));
  const esc = (t: string) => t.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const chunks: string[] = [];
  let cur = "";
  for (const line of md.split("\n")) { if (cur.length + line.length > 3300) { chunks.push(cur); cur = ""; } cur += line + "\n"; }
  if (cur) chunks.push(cur);
  chunks.slice(0, 14).forEach((c, n) => console.log(`::notice title=Device report ${n + 1}::${esc(c)}`));
  const grouped = { size: issues.length };
  if (STRICT && grouped.size > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
