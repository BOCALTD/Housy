/**
 * Accessibility check: runs axe (the standard automated WCAG 2.1 A/AA checker) on the main public and signed-in pages,
 * on a computer screen and a phone, in light and dark. Serious and critical problems fail the build when A11Y_STRICT is
 * true; moderate and minor ones are listed in the report. Writes device-report/a11y/report.md.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, devices, type Browser } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const STRICT = process.env.A11Y_STRICT === "true";
const OUT = "device-report/a11y";
const host = new URL(BASE).hostname;

type Found = { id: string; impact: string; help: string; url: string; page: string; screen: string; nodes: string[] };

async function main() {
  const lines = (process.env.SESSION_OUT ?? execFileSync("npx", ["tsx", "scripts/smoke-session.ts"], { encoding: "utf8" })).trim().split("\n");
  const [company, , seeker, admin] = [lines[0], lines[1], lines[2], lines[3]];
  const landing = await (await fetch(`${BASE}/`)).text();
  const prop = landing.match(/properties\/PROP-[A-Z0-9]+/)?.[0];
  const pages: { p: string; as: string }[] = [
    ...["/", "/login", "/join", "/forgot", "/browse", "/browse/rent", "/pricing", "/faq", "/about", "/safety", "/market", "/reels", "/blog", "/directory?kind=agents", "/calculators", "/compare", "/support", "/legal/privacy"].map((p) => ({ p, as: "" })),
    ...(prop ? [{ p: `/${prop}`, as: "" }, { p: `/${prop}`, as: seeker }] : []),
    ...["/me", "/me/saved", "/me/notifications", "/me/settings", "/me/security", "/messages", "/flatmates", "/reels"].map((p) => ({ p, as: seeker })),
    ...["/app", "/app/assets", "/app/crm", "/app/maintenance", "/app/team", "/app/settings", "/app/reports"].map((p) => ({ p, as: company })),
    ...["/admin", "/admin/errors", "/admin/settings"].map((p) => ({ p, as: admin })),
  ];
  const screens = [
    { name: "Computer, light", ctx: { viewport: { width: 1366, height: 860 } }, scheme: "light" as const },
    { name: "Phone, dark", ctx: devices["Pixel 7"], scheme: "dark" as const },
  ];
  mkdirSync(OUT, { recursive: true });
  const browser: Browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const found: Found[] = [];
  const failed: string[] = [];
  for (const s of screens) {
    const context = await browser.newContext({ ...s.ctx, colorScheme: s.scheme, reducedMotion: "reduce" });
    for (const { p, as } of pages) {
      await context.clearCookies();
      await context.addCookies([{ name: "cookie_choice", value: "essential", domain: host, path: "/" }, ...(as ? [{ name: "sid", value: as, domain: host, path: "/" }] : [])]);
      const page = await context.newPage();
      try {
        await page.goto(`${BASE}${p}`, { waitUntil: "load", timeout: 30000 });
        await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => undefined);
        await page.waitForTimeout(600); // let the opening fade finish so colours are read at full strength
        const r = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          // Map tiles and third-party embeds are not Housy's markup.
          .exclude(".maplibregl-canvas-container").exclude(".leaflet-pane").exclude("iframe")
          .analyze();
        for (const v of r.violations) found.push({ id: v.id, impact: v.impact ?? "minor", help: v.help, url: v.helpUrl, page: `${p}${as ? (as === seeker ? " (member)" : as === company ? " (company)" : " (admin)") : ""}`, screen: s.name, nodes: v.nodes.slice(0, 4).map((n) => `${n.target.join(" ")} — ${n.failureSummary?.split("\n").slice(1, 2).join(" ").trim() ?? ""}`.slice(0, 220)) });
      } catch (e) {
        failed.push(`${p} on ${s.name}: ${(e as Error).message.split("\n")[0]}`);
      } finally {
        await page.close();
      }
    }
    await context.close();
  }
  await browser.close();

  const blocking = found.filter((f) => f.impact === "serious" || f.impact === "critical");
  const byRule = new Map<string, Found[]>();
  for (const f of found) byRule.set(f.id, [...(byRule.get(f.id) ?? []), f]);
  const order = ["critical", "serious", "moderate", "minor"];
  const md = [
    "# Accessibility check (axe, WCAG 2.1 A and AA)",
    "",
    `${pages.length} pages on ${screens.map((s) => s.name).join(" and ")}.`,
    blocking.length ? `**${blocking.length} serious or critical problem(s)** across ${new Set(blocking.map((b) => b.id)).size} rule(s).` : "**No serious or critical problems.**",
    found.length - blocking.length ? `${found.length - blocking.length} moderate or minor finding(s) listed below for follow-up.` : "",
    failed.length ? `\nPages that did not open: ${failed.join("; ")}` : "",
    "",
    ...[...byRule.entries()].sort((a, b) => order.indexOf(a[1][0].impact) - order.indexOf(b[1][0].impact)).flatMap(([id, list]) => [
      `## ${list[0].impact}: ${list[0].help} (\`${id}\`)`,
      `[How to fix](${list[0].url}) · on ${list.length} page view(s)`,
      ...list.slice(0, 8).map((f) => `- ${f.page}, ${f.screen}: ${f.nodes.join("; ")}`),
      "",
    ]),
  ].join("\n");
  writeFileSync(`${OUT}/report.md`, md);
  console.log(md.split("\n").slice(0, 6).join("\n"));
  for (const b of blocking.slice(0, 30)) console.log(`::${STRICT ? "error" : "warning"}::a11y ${b.impact} ${b.id} on ${b.page} (${b.screen}): ${b.nodes[0] ?? ""}`);
  if (STRICT && (blocking.length || failed.length)) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
