import type { ErrorSource } from "@/generated/prisma/client";
import { withPlatformAdmin } from "../db";
import { browserOf, cleanPath, cleanText, deviceOf, fingerprint, ignorable, MAX_MESSAGE, MAX_STACK } from "../error-report-rules";
import { system } from "./rewards";

export type IncomingError = { message?: unknown; stack?: unknown; path?: unknown; digest?: unknown; userAgent?: string; userId?: string | null };

/**
 * Store a crash, or add one to the same crash already seen. A crash marked fixed that comes back is opened again.
 * Never throws: reporting an error must not cause another.
 */
export async function recordError(source: ErrorSource, e: IncomingError): Promise<void> {
  try {
    const message = cleanText(e.message, MAX_MESSAGE) || "Unknown error";
    const stack = cleanText(e.stack, MAX_STACK);
    if (ignorable(message, stack)) return;
    const path = cleanPath(e.path);
    const fp = fingerprint(source, message, stack, path);
    const ua = e.userAgent ?? "";
    const now = new Date();
    await system(async (tx) => {
      const had = await tx.errorReport.findUnique({ where: { fingerprint: fp }, select: { lastUserId: true } });
      const newPerson = !!e.userId && had?.lastUserId !== e.userId ? 1 : 0;
      await tx.errorReport.upsert({
        where: { fingerprint: fp },
        create: { fingerprint: fp, source, message, stack, path, device: deviceOf(ua), browser: browserOf(ua), digest: cleanText(e.digest, 60), people: newPerson, lastUserId: e.userId ?? null },
        update: {
          count: { increment: 1 }, people: { increment: newPerson }, lastSeenAt: now, resolvedAt: null, resolvedById: null,
          ...(ua ? { device: deviceOf(ua), browser: browserOf(ua) } : {}),
          ...(e.userId ? { lastUserId: e.userId } : {}),
          ...(stack ? { stack } : {}),
        },
      });
    });
  } catch { /* the database may be the thing that is down */ }
}

export type ErrorRow = Awaited<ReturnType<typeof listErrors>>["rows"][number];

export async function listErrors(adminId: string, opts: { status?: "open" | "fixed"; source?: ErrorSource | ""; page?: number } = {}) {
  const take = 25;
  const page = Math.max(0, opts.page ?? 0);
  const where = { resolvedAt: opts.status === "fixed" ? { not: null } : null, ...(opts.source ? { source: opts.source } : {}) };
  return withPlatformAdmin(adminId, async (tx) => {
    const [rows, total, open, today] = await Promise.all([
      tx.errorReport.findMany({ where, orderBy: { lastSeenAt: "desc" }, skip: page * take, take }),
      tx.errorReport.count({ where }),
      tx.errorReport.count({ where: { resolvedAt: null } }),
      tx.errorReport.count({ where: { resolvedAt: null, lastSeenAt: { gte: new Date(Date.now() - 86_400_000) } } }),
    ]);
    return { rows, total, open, today, take, page };
  });
}

/** Open crashes seen in the last day, for the admin home page. */
export const recentErrorCount = (adminId: string) =>
  withPlatformAdmin(adminId, (tx) => tx.errorReport.count({ where: { resolvedAt: null, lastSeenAt: { gte: new Date(Date.now() - 86_400_000) } } }));

/** Mark fixed (it opens again by itself if it happens again), or open it again by hand. */
export async function setErrorFixed(adminId: string, id: string, fixed: boolean): Promise<void> {
  await withPlatformAdmin(adminId, (tx) => tx.errorReport.update({ where: { id }, data: fixed ? { resolvedAt: new Date(), resolvedById: adminId } : { resolvedAt: null, resolvedById: null } }));
}

/** Fixed crashes that have not come back in 90 days are cleared away. */
export async function pruneErrors(): Promise<number> {
  return system(async (tx) => (await tx.errorReport.deleteMany({ where: { resolvedAt: { lt: new Date(Date.now() - 90 * 86_400_000) } } })).count);
}
