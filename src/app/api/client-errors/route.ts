import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { rateLimit } from "@/lib/ratelimit";
import { visitorIp } from "@/lib/request-ip";
import { recordError } from "@/lib/services/error-reports";

export const dynamic = "force-dynamic";

/**
 * The browser reports a crash here (see ErrorReporter). Only from this site's own pages, small bodies, and a few per
 * visitor in ten minutes, so it cannot be used to fill the database. Always answers 204: the page has nothing to do.
 */
export async function POST(req: Request) {
  const none = new NextResponse(null, { status: 204 });
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (origin && host && new URL(origin).host !== host) return none;
  const raw = await req.text().catch(() => "");
  if (!raw || raw.length > 12_000) return none;
  if (!(await rateLimit(`client-error:${await visitorIp()}`, 20, 10 * 60 * 1000).catch(() => false))) return none;
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return none; }
  const session = await getSession().catch(() => null);
  await recordError("BROWSER", { message: body.message, stack: body.stack, path: body.path, digest: body.digest, userAgent: req.headers.get("user-agent") ?? "", userId: session?.user.id ?? null });
  return none;
}
