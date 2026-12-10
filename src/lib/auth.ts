import { envNow, loadRuntimeEnv } from "./runtime-env";
import { cache } from "react";
import { setRequestCurrency, setRequestTimeZone } from "./money-context";
import { COUNTRIES, isCountry } from "./regions";

const countryTimeZone = (c: string) => (isCountry(c) ? COUNTRIES[c].timeZone : "Africa/Lagos");
import { adminMfaMissing } from "./readiness";
import { cookies, headers } from "next/headers";
import { confirmedRecently, isSensitiveAction, isSensitivePath, REAUTH_MINUTES } from "./reauth-rules";
import { notFound, redirect } from "next/navigation";
import { prisma, withTenant } from "./db";
import { hashToken, newToken } from "./tokens";
import { can, type Action, type Role } from "./permissions";

const SESSION_COOKIE = "sid";
/** A random id that marks this browser, so a sign-in from a new one can be reported to the account holder. */
const DEVICE_COOKIE = "hdev";
const SESSION_DAYS = 14;

import { secureCookies } from "./cookie-security";
export { hashPassword, verifyPassword } from "./auth-hash";

/** Administrator sessions end after this many hours, whatever happens; everyone else stays signed in for SESSION_DAYS. */
export const ADMIN_SESSION_HOURS = 8;

export async function createSession(userId: string, companyId: string | null, opts: { hours?: number } = {}) {
  // A suspended or removed account never gets a session, whichever way it signs in.
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { suspendedAt: true, removedAt: true } });
  if (u?.removedAt) throw new Error("That email and password do not match an account.");
  if (u?.suspendedAt) throw new Error("This account is suspended. If you think this is a mistake, contact support from the email address on the account.");
  const token = newToken();
  const expiresAt = new Date(Date.now() + (opts.hours ? opts.hours * 36e5 : SESSION_DAYS * 864e5));
  // Every session starts from a password just entered, so it counts as confirmed for sensitive areas for the first minutes.
  await prisma.session.create({ data: { userId, companyId, tokenHash: hashToken(token), expiresAt, reauthAt: new Date() } });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: await secureCookies(),
    path: "/",
    expires: expiresAt,
  });
}

/**
 * After a password sign-in: tag this browser with a long-lived random id (kept only as a hash on the server) and email the
 * person if it is a browser they have not signed in from before. Never stops a sign-in.
 */
export async function rememberSignInDevice(userId: string): Promise<void> {
  try {
    const jar = await cookies();
    let id = jar.get(DEVICE_COOKIE)?.value ?? "";
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(id)) id = newToken();
    jar.set(DEVICE_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: await secureCookies(), path: "/", maxAge: 400 * 86400 });
    const h = await headers();
    const when = new Date().toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }) + " (Lagos time)";
    const { noteSignIn } = await import("./services/sign-in-alerts");
    await noteSignIn(userId, id, h.get("user-agent") ?? "", when);
  } catch { /* a sign-in alert must never block signing in */ }
}

/** The raw token of the current browser session, used to keep this device signed in when the others are signed out. */
export async function currentSessionToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

export async function destroySession() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  (await cookies()).delete(SESSION_COOKIE);
}

/** The current session and user, or null. Cached for the duration of one request. */
export const getSession = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { select: { id: true, email: true, name: true, isPlatformAdmin: true, mfaEnabledAt: true, suspendedAt: true, country: true, timeZone: true } } },
  });
  if (!session || session.expiresAt < new Date() || session.user.suspendedAt) return null;
  // Dates in the person's own time zone if they chose one; otherwise their country's, until a workspace says otherwise.
  if (session.user.timeZone) setRequestTimeZone(session.user.timeZone, true);
  else setRequestTimeZone(countryTimeZone(session.user.country));
  return session;
});

export async function setActiveCompany(companyId: string | null) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return;
  await prisma.session.update({ where: { tokenHash: hashToken(token) }, data: { companyId } });
}

export async function requireUser() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session.user;
}

export type Member = {
  userId: string;
  userName: string;
  isPlatformAdmin: boolean;
  membershipId: string;
  companyId: string;
  companyName: string;
  role: Role;
  /** Set when the platform has suspended the company: the workspace is closed until it is restored. */
  companySuspended: boolean;
  /** Where the business works and the currency its money is in (see regions.ts). */
  country: string;
  currency: string;
  /** The workspace's time zone (its own choice, or its country's usual one). */
  timeZone: string;
};

/** The signed-in user's active, non-suspended membership in their selected company. Cached per request. */
export const getMember = cache(async (): Promise<Member | null> => {
  const session = await getSession();
  if (!session || !session.companyId) return null;
  const { companyId, user } = session;
  const membership = await withTenant(companyId, user.id, (tx) =>
    tx.membership.findFirst({
      where: { companyId, userId: user.id, status: "ACTIVE" },
      include: { company: { select: { name: true, suspendedAt: true, country: true, currency: true, timeZone: true } } },
    }),
  );
  if (!membership) return null;
  setRequestCurrency(membership.company.currency);
  const companyZone = membership.company.timeZone || countryTimeZone(membership.company.country);
  setRequestTimeZone(companyZone);
  return {
    userId: user.id,
    userName: user.name,
    isPlatformAdmin: user.isPlatformAdmin,
    membershipId: membership.id,
    companyId,
    companyName: membership.company.name,
    role: membership.role as Role,
    companySuspended: !!membership.company.suspendedAt,
    country: membership.company.country,
    currency: membership.company.currency,
    timeZone: companyZone,
  };
});

/** Require a company member, optionally with a permission. Redirects or throws otherwise. */
export async function requireMember(action?: Action): Promise<Member> {
  const session = await getSession();
  if (!session) redirect("/login");
  const member = await getMember();
  if (!member) redirect("/app/switch");
  if (member.companySuspended) redirect("/suspended");
  if (action && !can(member.role, action)) {
    throw new Error("You do not have permission to do that. Ask your company administrator.");
  }
  if (isSensitiveAction(action)) await requireRecentConfirm(session);
  return member;
}

/**
 * Sensitive areas ask for the password again (and the two-step code when on) unless this session confirmed in the last
 * REAUTH_MINUTES. A confirmed save there restarts the time. Otherwise the person is sent to confirm, then back to the page.
 */
async function requireRecentConfirm(session: { id: string; reauthAt: Date | null }) {
  const h = await headers();
  if (confirmedRecently(session)) {
    // Working in the area keeps the confirmation fresh (written at most once a minute); 15 minutes away asks again.
    if (session.reauthAt && Date.now() - session.reauthAt.getTime() > 60_000) {
      await prisma.session.updateMany({ where: { id: session.id, reauthAt: { gt: new Date(Date.now() - REAUTH_MINUTES * 60_000), lt: new Date() } }, data: { reauthAt: new Date() } });
    }
    return;
  }
  const path = h.get("x-housy-path") || "/";
  redirect(`/confirm?back=${encodeURIComponent(path)}${h.get("next-action") ? "&again=1" : ""}`);
}

/** True when this deployment requires two-step sign-in for platform administrators and this one has not turned it on. */
export function adminNeedsMfa(user: { mfaEnabledAt?: Date | null }) {
  return adminMfaMissing(envNow(), user);
}

export async function requirePlatformAdmin() {
  // Not "sign in first" and not "go home": to anyone who is not a signed-in administrator, the admin area does not exist.
  const session = await getSession();
  if (!session?.user.isPlatformAdmin) notFound();
  const user = session.user;
  await loadRuntimeEnv();
  // When REQUIRE_ADMIN_MFA=true, an administrator without two-step sign-in can reach only the page that turns it on.
  if (adminNeedsMfa(user)) redirect("/me/security?error=" + encodeURIComponent("Platform administrators must turn on two-step sign-in before using the admin pages."));
  if (isSensitivePath((await headers()).get("x-housy-path") || "")) await requireRecentConfirm(session);
  return user;
}
