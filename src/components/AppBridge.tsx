"use client";

import { useEffect } from "react";

/**
 * Runs only inside the Housy phone app (the app's native layer adds window.Capacitor to the page; in a browser this does
 * nothing). It turns on the native parts: notifications to the phone (the token is handed to the server), opening the right
 * page when a notification or a Housy link is tapped, the Android back button, and the phone's own share sheet.
 */
type Listener = { remove: () => void };
type Plugin = Record<string, (...a: never[]) => Promise<unknown>> & { addListener?: (e: string, cb: (x: never) => void) => Promise<Listener> | Listener };
type Cap = { isNativePlatform?: () => boolean; getPlatform?: () => string; Plugins: Record<string, Plugin | undefined> };

const cap = (): Cap | null => {
  const c = (globalThis as { Capacitor?: Cap }).Capacitor;
  return c?.isNativePlatform?.() ? c : null;
};
export const inApp = () => !!cap();

/** The phone's share sheet, for ShareButton. Resolves false if it could not open. */
export async function nativeShare(d: { title: string; text: string; url: string }): Promise<boolean> {
  const share = cap()?.Plugins.Share as unknown as { share?: (o: { title: string; text: string; url: string; dialogTitle: string }) => Promise<unknown> } | undefined;
  if (!share?.share) return false;
  try { await share.share({ ...d, dialogTitle: "Share" }); return true; } catch (e) {
    // Closing the sheet is not a failure.
    if (/cancel/i.test(String((e as Error)?.message ?? e))) throw Object.assign(new Error("cancelled"), { name: "AbortError" });
    return false;
  }
}

const TOKEN_KEY = "hx-app-push";
const store = { get: () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } }, set: (v: string | null) => { try { if (v) localStorage.setItem(TOKEN_KEY, v); else localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ } } };

/** Only same-site paths are followed; anything else is ignored. */
function openPath(raw: unknown) {
  if (typeof raw !== "string" || !raw) return;
  try {
    const u = new URL(raw, location.origin);
    if (u.origin === location.origin) location.assign(u.pathname + u.search + u.hash);
  } catch { /* not a link */ }
}

export default function AppBridge({ signedIn }: { signedIn: boolean }) {
  useEffect(() => {
    const c = cap();
    if (!c) return;
    const platform = c.getPlatform?.() === "ios" ? "ios" : "android";
    document.documentElement.classList.add("in-app", `in-app-${platform}`);
    const subs: Listener[] = [];
    const on = async (p: Plugin | undefined, e: string, cb: (x: never) => void) => { const l = await p?.addListener?.(e, cb); if (l) subs.push(l); };
    const { PushNotifications: push, App: app } = c.Plugins;

    // Android back button: back through the pages, then leave the app.
    void on(app, "backButton", ((x: { canGoBack: boolean }) => { if (x.canGoBack) history.back(); else void (app as unknown as { exitApp: () => Promise<void> }).exitApp(); }) as never);
    // A Housy link tapped elsewhere on the phone opens that page here.
    void on(app, "appUrlOpen", ((x: { url: string }) => openPath(x.url)) as never);
    // A notification tapped: open the page it is about.
    void on(push, "pushNotificationActionPerformed", ((x: { notification: { data?: { url?: string } } }) => openPath(x.notification?.data?.url)) as never);

    (async () => {
      const api = push as unknown as {
        checkPermissions: () => Promise<{ receive: string }>; requestPermissions: () => Promise<{ receive: string }>;
        register: () => Promise<void>; unregister?: () => Promise<void>;
        createChannel?: (c: { id: string; name: string; description: string; importance: number; visibility: number }) => Promise<void>;
      } | undefined;
      if (!api) return;
      if (!signedIn) {
        // Signed out: this phone stops getting the last person's notifications.
        const old = store.get();
        if (old) { store.set(null); void fetch("/api/app/push-token", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: old }) }).catch(() => {}); }
        return;
      }
      if (platform === "android") await api.createChannel?.({ id: "default", name: "Housy", description: "Messages, inspections and other activity", importance: 4, visibility: 1 }).catch(() => {});
      let perm = (await api.checkPermissions().catch(() => ({ receive: "denied" }))).receive;
      if (perm === "prompt" || perm === "prompt-with-rationale") perm = (await api.requestPermissions().catch(() => ({ receive: "denied" }))).receive;
      if (perm !== "granted") return;
      await on(push, "registration", ((t: { value: string }) => {
        store.set(t.value);
        void fetch("/api/app/push-token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ platform, token: t.value, label: platform === "ios" ? "iPhone app" : "Android app" }) }).catch(() => {});
      }) as never);
      await api.register().catch(() => {});
    })();
    return () => { for (const s of subs) s.remove(); };
  }, [signedIn]);
  return null;
}
