/** Phone app devices: registered per person, sent queued notifications through Firebase or Apple, removed when stale. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma, withPlatformAdmin, withUser } from "../../src/lib/db";
import { registerSeeker } from "../../src/lib/services/community";
import { addAppDevice, myAppDevices, processPushQueue, removeAppDevice } from "../../src/lib/services/push";
import { notify } from "../../src/lib/services/notifications";
import type { NativeSender } from "../../src/lib/native-push";
import { PASSWORD } from "./helpers";

after(() => prisma.$disconnect());
const uid = () => Math.random().toString(36).slice(2, 10);

test("app devices get notifications; stale tokens are removed; a token moves with the person signed in", async () => {
  const a = (await registerSeeker({ name: "App Person", email: `app-${uid()}@example.test`, password: PASSWORD })).userId;
  const b = (await registerSeeker({ name: "Other Person", email: `app2-${uid()}@example.test`, password: PASSWORD })).userId;
  const android = `fcm-${uid()}-${"x".repeat(40)}`, iphone = `${uid()}${"a".repeat(56)}`;
  await assert.rejects(addAppDevice(a, { platform: "windows", token: android, label: "" }), /not accepted/);
  await addAppDevice(a, { platform: "android", token: android, label: "" });
  await addAppDevice(a, { platform: "ios", token: iphone, label: "Ada's iPhone" });
  await addAppDevice(a, { platform: "android", token: android, label: "" }); // again: no duplicate
  assert.equal((await myAppDevices(a)).length, 2);

  await withUser(a, (tx) => notify(tx, a, { kind: "chat.message", title: "New message", body: "Hello", link: "/messages/1" }));
  const calls: { platform: string; token: string; url: string }[] = [];
  const sender: NativeSender = async (platform, token, m) => {
    calls.push({ platform, token, url: m.url });
    return platform === "IOS" ? { status: 410, gone: true } : { status: 200, gone: false };
  };
  const stats = await processPushQueue(null, new Date(), sender);
  assert.ok(stats.configured);
  assert.ok(calls.some((c) => c.platform === "ANDROID" && c.token === android && c.url === "/messages/1"));
  assert.ok(calls.some((c) => c.platform === "IOS" && c.token === iphone));
  const left = await myAppDevices(a);
  assert.deepEqual(left.map((d) => d.platform), ["ANDROID"], "the stale iPhone token was removed");
  assert.ok(left[0].lastSuccessAt);
  const sent = await withPlatformAdmin("system", (tx) => tx.pushOutbox.findFirst({ where: { userId: a, kind: "chat.message" } }));
  assert.ok(sent?.sentAt, "marked sent");

  // The same phone signed in as someone else: the token now belongs to them.
  await addAppDevice(b, { platform: "android", token: android, label: "" });
  assert.equal((await myAppDevices(a)).length, 0);
  assert.equal((await myAppDevices(b)).length, 1);
  await removeAppDevice(b, android);
  assert.equal((await myAppDevices(b)).length, 0);
});
