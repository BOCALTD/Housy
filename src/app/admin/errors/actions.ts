"use server";

import { requirePlatformAdmin } from "@/lib/auth";
import { act, str, withNotice } from "@/lib/forms";
import { setErrorFixed } from "@/lib/services/error-reports";

export async function errorFixedAction(form: FormData) {
  const back = str(form, "back").startsWith("/admin/errors") ? str(form, "back") : "/admin/errors";
  return act(back, async () => {
    const a = await requirePlatformAdmin();
    const fixed = str(form, "fixed") === "1";
    await setErrorFixed(a.id, str(form, "id"), fixed);
    return withNotice(back, fixed ? "Marked fixed. It opens again by itself if it happens again." : "Opened again.");
  });
}
