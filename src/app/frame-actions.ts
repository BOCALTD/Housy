"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { markRead } from "@/lib/services/notifications";

/** The bell's "Mark all as read". */
export async function markAllNoticesReadAction(_form: FormData): Promise<void> {
  const user = await requireUser();
  await markRead(user.id, null);
  revalidatePath("/", "layout");
}

/** Opening one notice marks it read, in the background (the page moves on at once; the bell has already taken it off). */
export async function markNoticeReadAction(id: string): Promise<void> {
  try {
    const user = await requireUser();
    if (typeof id === "string" && id.length <= 64) await markRead(user.id, id);
  } catch { /* the next check of the bell shows the true count */ }
}
