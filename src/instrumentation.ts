/** Runs once when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { tuneNetwork } = await import("./lib/network");
    tuneNetwork();
    // Settings saved in Admin, Connections: loaded now, then kept fresh.
    const { loadRuntimeEnv } = await import("./lib/runtime-env");
    await loadRuntimeEnv(true).catch(() => {});
  }
}

/** Next.js calls this when a page, action or route fails on the server: it goes to Admin → Crash reports. */
export async function onRequestError(err: unknown, request: { path: string; headers: Record<string, string | string[] | undefined> }) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const e = err as { message?: string; stack?: string; digest?: string };
  const ua = request.headers["user-agent"];
  const { recordError } = await import("./lib/services/error-reports");
  await recordError("SERVER", { message: e?.message, stack: e?.stack, digest: e?.digest, path: request.path, userAgent: Array.isArray(ua) ? ua[0] : ua ?? "" });
}
