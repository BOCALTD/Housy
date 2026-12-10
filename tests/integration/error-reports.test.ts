/** Crash reports: grouped, counted, reopened when they come back, and readable only by platform administrators. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma, withUser } from "../../src/lib/db";
import { listErrors, recentErrorCount, recordError, setErrorFixed } from "../../src/lib/services/error-reports";
import { registerSeeker } from "../../src/lib/services/community";
import { newPlatformAdmin, PASSWORD } from "./helpers";

after(() => prisma.$disconnect());
const uid = () => Math.random().toString(36).slice(2, 8);

test("crash reports group, count, reopen, and stay private to administrators", async () => {
  const admin = await newPlatformAdmin();
  const { userId } = await registerSeeker({ name: "Crash Tester", email: `crash-${uid()}@example.test`, password: PASSWORD });
  const msg = `Cannot read properties of undefined (reading 'price') ${uid()}`;
  const ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1";
  await recordError("BROWSER", { message: msg, stack: "TypeError\n at Card (/_next/static/chunks/a.js:1:2)", path: "/properties/PROP-AB12CD?token=secret", userAgent: ua, userId });
  await recordError("BROWSER", { message: msg, stack: "TypeError\n at Card (/_next/static/chunks/a.js:9:9)", path: "/properties/PROP-ZZ99YY", userAgent: ua, userId });
  await recordError("BROWSER", { message: "ResizeObserver loop limit exceeded" });

  let list = await listErrors(admin.id);
  const row = list.rows.find((r) => r.message === msg);
  assert.ok(row, "stored");
  assert.equal(row.count, 2, "the same crash on the same kind of page is one report");
  assert.equal(row.people, 1);
  assert.equal(row.path, "/properties/:ref", "no query string, ids folded");
  assert.equal(row.device, "Phone");
  assert.ok(!list.rows.some((r) => /ResizeObserver/.test(r.message)), "noise is ignored");
  assert.ok((await recentErrorCount(admin.id)) >= 1);

  await setErrorFixed(admin.id, row.id, true);
  list = await listErrors(admin.id, { status: "fixed" });
  assert.ok(list.rows.some((r) => r.id === row.id));
  await recordError("BROWSER", { message: msg, stack: "TypeError\n at Card (/_next/static/chunks/a.js:3:3)", path: "/properties/PROP-QQ11WW" });
  list = await listErrors(admin.id);
  assert.equal(list.rows.find((r) => r.id === row.id)?.count, 3, "it came back, so it is open again");

  assert.equal(await withUser(userId, (tx) => tx.errorReport.count()), 0, "members cannot read crash reports");
  await assert.rejects(withUser(userId, (tx) => tx.errorReport.create({ data: { fingerprint: uid(), source: "BROWSER", message: "x" } })));
});
