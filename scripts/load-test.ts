/**
 * Load test: many visitors at once, a mix of what people really open (the home page, search, a property, reels, the
 * agents directory, the notification bell for signed-in members). Ramps up in steps and reports, for each step, requests
 * per second, response times (median, 95th and 99th percentile) and errors, so the point where the server starts to strain
 * is visible. Writes device-report/load/report.md.
 *
 *   BASE_URL=http://localhost:3100 npx tsx scripts/load-test.ts
 *   LOAD_STEPS=25,50,100,200 LOAD_SECONDS=20 (defaults)  LOAD_STRICT=true fails on >1% errors or a slow 95th percentile
 *   LOAD_P95_MS=2500 is the limit for the step at LOAD_GATE visitors (default 50); bigger steps are reported, not enforced.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";

const BASE = (process.env.BASE_URL ?? "http://localhost:3100").replace(/\/$/, "");
const STEPS = (process.env.LOAD_STEPS ?? "25,50,100,200").split(",").map(Number).filter((n) => n > 0);
const SECONDS = Number(process.env.LOAD_SECONDS ?? 20);
const STRICT = process.env.LOAD_STRICT === "true";
const GATE = Number(process.env.LOAD_GATE ?? 50);
const P95_LIMIT = Number(process.env.LOAD_P95_MS ?? 2500);
const OUT = "device-report/load";

type Target = { path: string; weight: number; cookie?: string; label: string };
type Sample = { ms: number; ok: boolean; label: string; status: number };

const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);

async function main() {
  const landing = await (await fetch(`${BASE}/`)).text();
  const prop = landing.match(/properties\/PROP-[A-Z0-9]+/)?.[0];
  let member = "";
  if (process.env.DATABASE_URL) {
    try { member = execFileSync("npx", ["tsx", "scripts/smoke-session.ts"], { encoding: "utf8" }).trim().split("\n")[2] ?? ""; } catch { member = ""; }
  }
  const targets: Target[] = [
    { label: "Home", path: "/", weight: 25 },
    { label: "Search (rent)", path: "/browse/rent", weight: 15 },
    { label: "Search with filters", path: "/browse/rent?minBeds=2&city=Lagos", weight: 8 },
    ...(prop ? [{ label: "A property", path: `/${prop}`, weight: 20 }] : []),
    { label: "Reels", path: "/reels", weight: 10 },
    { label: "Agents directory", path: "/directory?kind=agents", weight: 6 },
    { label: "Sign-in page", path: "/login", weight: 4 },
    { label: "Health", path: "/api/health", weight: 2 },
    ...(member ? [
      { label: "Bell (member)", path: "/api/notifications/summary", weight: 6, cookie: `sid=${member}` },
      { label: "My page (member)", path: "/me", weight: 4, cookie: `sid=${member}` },
    ] : []),
  ];
  const bag: Target[] = targets.flatMap((t) => Array(t.weight).fill(t));
  const secure = BASE.startsWith("https:");
  const agent = new (secure ? https : http).Agent({ keepAlive: true, maxSockets: Math.max(...STEPS) + 10 });
  const get = (path: string, cookie: string) => new Promise<number>((resolve) => {
    const req = (secure ? https : http).get(`${BASE}${path}`, { agent, timeout: 30_000, headers: { "user-agent": "HousyLoadTest/1", accept: "text/html,application/json", cookie } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode ?? 0)); res.on("error", () => resolve(0)); });
    req.on("timeout", () => { req.destroy(); resolve(0); });
    req.on("error", () => resolve(0));
  });

  const results: { users: number; rps: number; p50: number; p95: number; p99: number; max: number; errors: number; total: number; byLabel: Map<string, Sample[]>; statuses: Map<number, number> }[] = [];
  for (const users of STEPS) {
    const samples: Sample[] = [];
    const stopAt = Date.now() + SECONDS * 1000;
    const visitor = async () => {
      while (Date.now() < stopAt) {
        const t = bag[Math.floor(Math.random() * bag.length)];
        const start = performance.now();
        const status = await get(t.path, t.cookie ? `${t.cookie}; cookie_choice=essential` : "cookie_choice=essential");
        samples.push({ ms: performance.now() - start, ok: status > 0 && status < 400, label: t.label, status });
      }
    };
    const began = Date.now();
    await Promise.all(Array.from({ length: users }, visitor));
    const elapsed = (Date.now() - began) / 1000;
    const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
    const byLabel = new Map<string, Sample[]>();
    const statuses = new Map<number, number>();
    for (const s of samples) { byLabel.set(s.label, [...(byLabel.get(s.label) ?? []), s]); statuses.set(s.status, (statuses.get(s.status) ?? 0) + 1); }
    const r = { users, rps: samples.length / elapsed, p50: pct(ms, 50), p95: pct(ms, 95), p99: pct(ms, 99), max: ms[ms.length - 1] ?? 0, errors: samples.filter((s) => !s.ok).length, total: samples.length, byLabel, statuses };
    results.push(r);
    console.log(`${users} visitors: ${r.rps.toFixed(0)} req/s, median ${r.p50.toFixed(0)} ms, 95% ${r.p95.toFixed(0)} ms, 99% ${r.p99.toFixed(0)} ms, errors ${r.errors}/${r.total}`);
    await new Promise((res) => setTimeout(res, 3000)); // let the server settle between steps
  }
  agent.destroy();

  const gate = results.find((r) => r.users === GATE) ?? results[0];
  const errRate = (r: (typeof results)[number]) => (r.total ? r.errors / r.total : 1);
  const problems: string[] = [];
  if (gate && errRate(gate) > 0.01) problems.push(`${(errRate(gate) * 100).toFixed(1)}% of requests failed at ${gate.users} visitors (limit 1%)`);
  if (gate && gate.p95 > P95_LIMIT) problems.push(`95% of pages answered within ${gate.p95.toFixed(0)} ms at ${gate.users} visitors (limit ${P95_LIMIT} ms)`);
  const strain = results.find((r) => errRate(r) > 0.01 || r.p95 > P95_LIMIT);
  const f = (n: number) => `${Math.round(n)}`;
  const md = [
    "# Load test",
    "",
    `Each step keeps that many visitors browsing at once for ${SECONDS} seconds, each opening the next page as soon as the last one arrives (much heavier than real people, who pause to read). Pages: ${targets.map((t) => `${t.label} (${t.weight}%)`).join(", ")}.`,
    "",
    problems.length ? `**Problem:** ${problems.join("; ")}.` : `**Passed** at ${gate?.users} visitors: under 1% errors and 95% of pages within ${P95_LIMIT} ms.`,
    strain ? `The server starts to strain at about **${strain.users} visitors at once** on this machine.` : `No strain up to ${results[results.length - 1]?.users} visitors at once on this machine.`,
    "",
    "| Visitors at once | Requests per second | Median | 95% within | 99% within | Slowest | Errors |",
    "|---|---|---|---|---|---|---|",
    ...results.map((r) => `| ${r.users} | ${f(r.rps)} | ${f(r.p50)} ms | ${f(r.p95)} ms | ${f(r.p99)} ms | ${f(r.max)} ms | ${r.errors} of ${r.total}${r.errors ? ` (${[...r.statuses].filter(([s]) => s === 0 || s >= 400).map(([s, n]) => `${s === 0 ? "no answer" : s}: ${n}`).join(", ")})` : ""} |`),
    "",
    `## By page, at ${results[results.length - 1]?.users} visitors`,
    "",
    "| Page | Requests | Median | 95% within | Errors |",
    "|---|---|---|---|---|",
    ...[...(results[results.length - 1]?.byLabel ?? new Map<string, Sample[]>())].map(([label, list]) => { const s = list.map((x) => x.ms).sort((a, b) => a - b); return `| ${label} | ${list.length} | ${f(pct(s, 50))} ms | ${f(pct(s, 95))} ms | ${list.filter((x) => !x.ok).length} |`; }),
    "",
    "A CI machine has 2 to 4 processor cores and runs the database on the same machine; a production server with its own database does better. Re-run on the real server before launch: `BASE_URL=https://your-domain LOAD_STEPS=25,50,100 npx tsx scripts/load-test.ts` (at a quiet hour).",
  ].join("\n");
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/report.md`, md);
  console.log(md.split("\n").slice(4, 6).join("\n"));
  for (const p of problems) console.log(`::${STRICT ? "error" : "warning"}::Load test: ${p}`);
  if (STRICT && problems.length) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
