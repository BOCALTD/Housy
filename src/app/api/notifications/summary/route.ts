import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { myNotifications, unreadCount } from "@/lib/services/notifications";

export const dynamic = "force-dynamic";

/** The bell asks for this every so often and after each page change: how many are unread, and the latest few. */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ unread: 0, recent: [] }, { headers: { "Cache-Control": "no-store" } });
  const [unread, notes] = await Promise.all([unreadCount(session.user.id).catch(() => 0), myNotifications(session.user.id, 8).catch(() => [])]);
  return NextResponse.json(
    { unread, recent: notes.map((n) => ({ id: n.id, title: n.title, body: n.body.slice(0, 140), link: n.link ?? "", at: n.createdAt.toISOString(), unread: !n.readAt })) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
