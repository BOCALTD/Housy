import { createHash } from "node:crypto";
import { prisma, withUser } from "../db";
import { browserOf, deviceOf } from "../error-report-rules";
import { enqueueEmail } from "./notifications";

const hash = (id: string) => createHash("sha256").update(`housy-device:${id}`).digest("hex");

/** "Chrome on Windows (computer)": a plain name for the browser someone signed in from. */
export function deviceLabel(ua: string): string {
  const b = browserOf(ua), d = deviceOf(ua).toLowerCase();
  return [b || "A web browser", d && `(${d})`].filter(Boolean).join(" ");
}

/**
 * A successful sign-in: remember this browser, and if the person has signed in before from other browsers but never this
 * one, email them a security notice saying where and when. The very first sign-in is never reported.
 */
export async function noteSignIn(userId: string, deviceId: string, ua: string, when: string): Promise<"new" | "known" | "first"> {
  const h = hash(deviceId);
  const label = deviceLabel(ua);
  return withUser(userId, async (tx) => {
    const seen = await tx.knownDevice.findUnique({ where: { userId_deviceHash: { userId, deviceHash: h } }, select: { id: true } });
    if (seen) { await tx.knownDevice.update({ where: { id: seen.id }, data: { lastSeenAt: new Date(), label } }); return "known" as const; }
    const others = await tx.knownDevice.count({ where: { userId } });
    await tx.knownDevice.create({ data: { userId, deviceHash: h, label } });
    // Keep the 20 most recent browsers.
    const old = await tx.knownDevice.findMany({ where: { userId }, orderBy: { lastSeenAt: "desc" }, skip: 20, select: { id: true } });
    if (old.length) await tx.knownDevice.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    if (!others) return "first" as const;
    await enqueueEmail(tx, userId, {
      kind: "security.new_sign_in", template: "security_notice", ref: h.slice(0, 16),
      vars: { title: "New sign-in to your account", body: "Your account was just signed in to from a browser we have not seen before. If this was you, there is nothing to do.", facts: [{ label: "Device", value: label }, { label: "When", value: when }], cta: "Check your devices", link: "/me/security" },
    });
    return "new" as const;
  });
}

/** For tests and the account page: browsers this person has signed in from. */
export const knownDevices = (userId: string) => prisma.knownDevice.findMany({ where: { userId }, orderBy: { lastSeenAt: "desc" } });
