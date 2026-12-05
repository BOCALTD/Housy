"use server";

import { followWithUndo, markReadWithUndo } from "@/lib/services/undo-everyday";

import { getSession, requireUser } from "@/lib/auth";
import { act, messageFor, str, withNotice } from "@/lib/forms";

export async function markReadAction(form: FormData) {
  return act("/me/notifications", async () => {
    const user = await requireUser();
    const undo = await markReadWithUndo(user.id, str(form, "id") || null);
    return undo ? withNotice("/me/notifications", str(form, "id") ? "Marked as read." : "All marked as read.", undo) : "/me/notifications";
  });
}

export async function followAction(form: FormData) {
  const back = str(form, "back") || "/directory";
  return act(back, async () => {
    const user = await requireUser();
    const undo = await followWithUndo(user.id, str(form, "kind") as never, str(form, "targetId"), true);
    return withNotice(back, "You are now following.", undo);
  });
}

export async function unfollowAction(form: FormData) {
  const back = str(form, "back") || "/me/following";
  return act(back, async () => {
    const user = await requireUser();
    const undo = await followWithUndo(user.id, str(form, "kind") as never, str(form, "targetId"), false);
    return withNotice(back, "You stopped following.", undo);
  });
}

/**
 * Follow or stop following from a button that stays where it is: no page change, no jump. Returns what the button should
 * show, and an undo code for the "Undo" in the message.
 */
export async function toggleFollow(kind: string, targetId: string, on: boolean): Promise<{ ok: true; following: boolean; undo: string | null } | { ok: false; error: string; signIn?: true }> {
  const session = await getSession().catch(() => null);
  if (!session) return { ok: false, error: "Sign in to follow.", signIn: true };
  if (!["AGENT", "COMPANY", "DEVELOPER"].includes(kind) || !/^[0-9a-f-]{36}$/i.test(targetId)) return { ok: false, error: "That profile is not available to follow." };
  try {
    const undo = await followWithUndo(session.user.id, kind as never, targetId, on);
    return { ok: true, following: on, undo: undo ?? null };
  } catch (err) {
    return { ok: false, error: messageFor(err) };
  }
}
