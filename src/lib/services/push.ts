// Push notifications to people's phones and computers. Devices are added by the person; messages are queued by notify()
// and sent by a job every minute. Nothing is sent until VAPID keys are configured.
import { envNow, loadRuntimeEnv } from "../runtime-env";
import { nativeSenderFromEnv, type NativeSender } from "../native-push";
import { withPlatformAdmin, withUser } from "../db";
import { makeSender, validSubscription, vapidFromEnv, type PushSender } from "../webpush";

const SYSTEM = "system";
const MAX_DEVICES = 10;
const MAX_ATTEMPTS = 5;
const KEEP_HOURS = 24;
const BATCH = 200;

export const pushPublicKey = () => vapidFromEnv()?.publicKey ?? null;

export async function myDevices(userId: string) {
  return withUser(userId, (tx) => tx.pushSubscription.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true, endpoint: true, label: true, createdAt: true, lastSuccessAt: true } }));
}

/** Save the subscription a browser handed over. The same browser subscribing again replaces its old record. */
export async function addDevice(userId: string, input: { endpoint: string; p256dh: string; auth: string; label: string }) {
  if (!validSubscription(input)) throw new Error("This browser's push details were not accepted");
  const label = input.label.trim().slice(0, 120);
  // The endpoint is unique across everyone: if this browser was signed in as someone else before, their record goes first.
  await withPlatformAdmin(SYSTEM, (tx) => tx.pushSubscription.deleteMany({ where: { endpoint: input.endpoint, userId: { not: userId } } }));
  await withUser(userId, async (tx) => {
    const count = await tx.pushSubscription.count({ where: { userId, endpoint: { not: input.endpoint } } });
    if (count >= MAX_DEVICES) throw new Error(`You can receive notifications on up to ${MAX_DEVICES} devices. Remove one first.`);
    await tx.pushSubscription.deleteMany({ where: { userId, endpoint: input.endpoint } });
    await tx.pushSubscription.create({ data: { userId, endpoint: input.endpoint, p256dh: input.p256dh, auth: input.auth, label } });
  });
}

export async function removeDevice(userId: string, idOrEndpoint: string) {
  await withUser(userId, (tx) => tx.pushSubscription.deleteMany({ where: { userId, OR: [{ id: idOrEndpoint }, { endpoint: idOrEndpoint }] } }));
}

/** The phone app hands over its push token after the person allows notifications. One record per token. */
export async function addAppDevice(userId: string, input: { platform: string; token: string; label: string }) {
  const platform = input.platform === "ios" ? "IOS" : input.platform === "android" ? "ANDROID" : null;
  const token = input.token.trim();
  if (!platform || !/^[A-Za-z0-9:_\-.]{20,4096}$/.test(token)) throw new Error("This phone's notification details were not accepted");
  const label = input.label.trim().slice(0, 120) || (platform === "IOS" ? "iPhone app" : "Android app");
  await withPlatformAdmin(SYSTEM, (tx) => tx.appPushDevice.deleteMany({ where: { token, userId: { not: userId } } }));
  await withUser(userId, async (tx) => {
    const had = await tx.appPushDevice.findUnique({ where: { token } });
    if (had) { await tx.appPushDevice.update({ where: { id: had.id }, data: { label, failures: 0 } }); return; }
    const count = await tx.appPushDevice.count({ where: { userId } });
    if (count >= MAX_DEVICES) {
      const oldest = await tx.appPushDevice.findFirst({ where: { userId }, orderBy: { updatedAt: "asc" } });
      if (oldest) await tx.appPushDevice.delete({ where: { id: oldest.id } });
    }
    await tx.appPushDevice.create({ data: { userId, platform, token, label } });
  });
}

/** Signing out of the app, or turning notifications off there. */
export async function removeAppDevice(userId: string, token: string) {
  await withUser(userId, (tx) => tx.appPushDevice.deleteMany({ where: { userId, token } }));
}

export async function myAppDevices(userId: string) {
  return withUser(userId, (tx) => tx.appPushDevice.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true, platform: true, label: true, createdAt: true, lastSuccessAt: true } }));
}

/** Send what is waiting. Returns counts for the job log. */
export async function processPushQueue(sender: PushSender | null = null, now = new Date(), nativeSender: NativeSender | null = null) {
  await loadRuntimeEnv();
  const keys = vapidFromEnv();
  const send = sender ?? (keys ? makeSender(keys) : null);
  const native = nativeSender ?? nativeSenderFromEnv(envNow());
  const stats = { sent: 0, failed: 0, dropped: 0, devicesRemoved: 0, configured: !!send || !!native };
  await withPlatformAdmin(SYSTEM, async (tx) => {
    // Old messages are not worth delivering late; messages for people with no device are never sent.
    await tx.pushOutbox.deleteMany({ where: { OR: [{ createdAt: { lt: new Date(now.getTime() - KEEP_HOURS * 3600_000) } }, { sentAt: { not: null }, createdAt: { lt: new Date(now.getTime() - 3600_000) } }, { attempts: { gte: MAX_ATTEMPTS } }] } });
  });
  if (!send && !native) return stats;
  // Most people have no device: drop their messages in one statement, so the batch below is only real work.
  stats.dropped += await withPlatformAdmin(SYSTEM, (tx) => tx.$executeRaw`DELETE FROM push_outbox o WHERE o.sent_at IS NULL AND NOT EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = o.user_id) AND NOT EXISTS (SELECT 1 FROM app_push_devices a WHERE a.user_id = o.user_id)`);
  const due = await withPlatformAdmin(SYSTEM, (tx) => tx.pushOutbox.findMany({ where: { sentAt: null }, orderBy: { createdAt: "asc" }, take: BATCH }));
  if (due.length === 0) return stats;
  const people = [...new Set(due.map((d) => d.userId))];
  const devices = send ? await withPlatformAdmin(SYSTEM, (tx) => tx.pushSubscription.findMany({ where: { userId: { in: people } } })) : [];
  const phones = native ? await withPlatformAdmin(SYSTEM, (tx) => tx.appPushDevice.findMany({ where: { userId: { in: people } } })) : [];
  for (const m of due) {
    const mine = devices.filter((d) => d.userId === m.userId);
    const myPhones = phones.filter((d) => d.userId === m.userId);
    if (mine.length === 0 && myPhones.length === 0) { await withPlatformAdmin(SYSTEM, (tx) => tx.pushOutbox.delete({ where: { id: m.id } })); stats.dropped += 1; continue; }
    let delivered = false, retry = false;
    const url = m.link.startsWith("/") ? m.link : "/me/notifications";
    for (const p of myPhones) {
      const r = await native!(p.platform, p.token, { title: m.title, body: m.body, url, tag: m.kind }).catch(() => ({ status: 0, gone: false }));
      if (r.status >= 200 && r.status < 300) {
        delivered = true;
        await withPlatformAdmin(SYSTEM, (tx) => tx.appPushDevice.update({ where: { id: p.id }, data: { lastSuccessAt: now, failures: 0 } }));
      } else if (r.gone) {
        await withPlatformAdmin(SYSTEM, (tx) => tx.appPushDevice.delete({ where: { id: p.id } }));
        stats.devicesRemoved += 1;
      } else {
        retry = true;
        const failures = p.failures + 1;
        await withPlatformAdmin(SYSTEM, (tx) => failures >= 20 ? tx.appPushDevice.delete({ where: { id: p.id } }) : tx.appPushDevice.update({ where: { id: p.id }, data: { failures } }));
      }
    }
    for (const d of send ? mine : []) {
      try {
        const r = await send!({ endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth }, { title: m.title, body: m.body, url, tag: m.kind });
        if (r.status >= 200 && r.status < 300) {
          delivered = true;
          await withPlatformAdmin(SYSTEM, (tx) => tx.pushSubscription.update({ where: { id: d.id }, data: { lastSuccessAt: now, failures: 0 } }));
        } else if (r.status === 404 || r.status === 410) {
          await withPlatformAdmin(SYSTEM, (tx) => tx.pushSubscription.delete({ where: { id: d.id } }));
          stats.devicesRemoved += 1;
        } else {
          retry = true;
          const failures = d.failures + 1;
          await withPlatformAdmin(SYSTEM, (tx) => failures >= 20 ? tx.pushSubscription.delete({ where: { id: d.id } }) : tx.pushSubscription.update({ where: { id: d.id }, data: { failures } }));
        }
      } catch {
        retry = true;
      }
    }
    if (delivered || !retry) {
      await withPlatformAdmin(SYSTEM, (tx) => tx.pushOutbox.update({ where: { id: m.id }, data: { sentAt: now, attempts: { increment: 1 } } }));
      if (delivered) stats.sent += 1; else stats.dropped += 1;
    } else {
      await withPlatformAdmin(SYSTEM, (tx) => tx.pushOutbox.update({ where: { id: m.id }, data: { attempts: { increment: 1 } } }));
      stats.failed += 1;
    }
  }
  return stats;
}

/** Send a test message straight to the person's devices, so they can see it works. */
export async function sendTestPush(userId: string, sender: PushSender | null = null, nativeSender: NativeSender | null = null) {
  await loadRuntimeEnv();
  const keys = vapidFromEnv();
  const send = sender ?? (keys ? makeSender(keys) : null);
  const native = nativeSender ?? nativeSenderFromEnv(envNow());
  if (!send && !native) throw new Error("Push notifications are not set up on this server yet");
  const devices = send ? await withUser(userId, (tx) => tx.pushSubscription.findMany({ where: { userId } })) : [];
  const phones = native ? await withUser(userId, (tx) => tx.appPushDevice.findMany({ where: { userId } })) : [];
  if (devices.length === 0 && phones.length === 0) throw new Error("Turn on notifications on this device first");
  let ok = 0;
  for (const p of phones) {
    const r = await native!(p.platform, p.token, { title: "Notifications are working", body: "You will see inspection updates, messages and other activity here.", url: "/me/notification-settings", tag: "push.test" }).catch(() => ({ status: 0, gone: false }));
    if (r.status >= 200 && r.status < 300) ok += 1;
    else if (r.gone) await withUser(userId, (tx) => tx.appPushDevice.deleteMany({ where: { id: p.id } }));
  }
  for (const d of devices) {
    const r = await send!({ endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth }, { title: "Notifications are working", body: "You will see inspection updates, messages and other activity here.", url: "/me/notification-settings", tag: "push.test" }).catch(() => ({ status: 0 }));
    if (r.status >= 200 && r.status < 300) ok += 1;
    else if (r.status === 404 || r.status === 410) await withUser(userId, (tx) => tx.pushSubscription.deleteMany({ where: { id: d.id } }));
  }
  return { devices: devices.length + phones.length, delivered: ok };
}
