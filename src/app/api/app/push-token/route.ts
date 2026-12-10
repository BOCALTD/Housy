import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { rateLimit } from "@/lib/ratelimit";
import { addAppDevice, removeAppDevice } from "@/lib/services/push";

export const dynamic = "force-dynamic";

/** Only from this site's own pages (the app shows the site, so the browser sends its own origin). */
function sameSite(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  return !origin || !host || new URL(origin).host === host;
}

/** The phone app hands over its push token after the person allows notifications (see AppBridge). */
export async function POST(req: Request) {
  if (!sameSite(req)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  if (!(await rateLimit(`app-push:${s.user.id}`, 30, 60 * 60 * 1000))) return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  const b = (await req.json().catch(() => ({}))) as { platform?: string; token?: string; label?: string };
  try {
    await addAppDevice(s.user.id, { platform: String(b.platform ?? ""), token: String(b.token ?? ""), label: String(b.label ?? "") });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

/** Turning notifications off in the app, or signing out there. */
export async function DELETE(req: Request) {
  if (!sameSite(req)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const s = await getSession();
  if (!s) return NextResponse.json({ ok: true });
  const b = (await req.json().catch(() => ({}))) as { token?: string };
  await removeAppDevice(s.user.id, String(b.token ?? ""));
  return NextResponse.json({ ok: true });
}
