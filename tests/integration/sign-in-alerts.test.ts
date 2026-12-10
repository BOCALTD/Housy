/** A sign-in from a browser the person has not used before is emailed to them; the first sign-in and known browsers are not. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma, withPlatformAdmin, withUser } from "../../src/lib/db";
import { registerSeeker } from "../../src/lib/services/community";
import { noteSignIn, deviceLabel } from "../../src/lib/services/sign-in-alerts";
import { PASSWORD } from "./helpers";

after(() => prisma.$disconnect());
const uid = () => Math.random().toString(36).slice(2, 8);
const CHROME_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1";

test("new-browser sign-in alerts", async () => {
  const { userId } = await registerSeeker({ name: "Alert Tester", email: `alert-${uid()}@example.test`, password: PASSWORD });
  assert.equal(await noteSignIn(userId, `laptop${uid()}xxxxxxxxxxxxxxxx`.slice(0, 30), CHROME_WIN, "10 Dec 2026, 09:00"), "first");
  const laptop = (await withUser(userId, (tx) => tx.knownDevice.findMany({ where: { userId } })))[0];
  assert.equal(laptop.label, "Chrome on Windows (computer)");
  const outbox = () => withPlatformAdmin("system", (tx) => tx.emailOutbox.findMany({ where: { userId, kind: "security.new_sign_in" } }));
  assert.equal((await outbox()).length, 0, "the first sign-in is not reported");

  const phone = `phone${uid()}yyyyyyyyyyyyyyyyyy`;
  assert.equal(await noteSignIn(userId, phone, IPHONE, "10 Dec 2026, 09:05"), "new");
  const sent = await outbox();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].template, "security_notice");
  assert.match(JSON.stringify(sent[0].vars), /Safari on iOS \(phone\)/);
  assert.equal(await noteSignIn(userId, phone, IPHONE, "10 Dec 2026, 09:10"), "known", "the same browser again is not reported");
  assert.equal((await outbox()).length, 1);
  assert.equal(deviceLabel(""), "A web browser");
});
