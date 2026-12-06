"use client";

import Link from "next/link";
import { markNoticeReadAction } from "@/app/frame-actions";

/** A notice's title on the Notifications page: opening it marks it read (in the background) and updates the bell. */
export function NoticeLink({ id, href, unread, children }: { id: string; href: string; unread: boolean; children: React.ReactNode }) {
  const go = href && href.startsWith("/") && !href.startsWith("//") ? href : "/me/notifications";
  return (
    <Link href={go} onClick={() => { if (unread) void markNoticeReadAction(id).then(() => window.dispatchEvent(new Event("housy:notices"))); }}>
      {children}
    </Link>
  );
}
