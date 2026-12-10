// Notifications to the Housy phone apps: Android through Firebase Cloud Messaging (HTTP v1 API), iPhone straight through
// Apple's push service (APNs, token-based). Keys come from Admin → Connections → Phone apps. Node's own crypto and http2
// only; no SDKs.
import { createPrivateKey, createSign, sign as signRaw } from "node:crypto";
import { connect, constants } from "node:http2";

export type NativeMessage = { title: string; body: string; url: string; tag: string };
export type NativeResult = { status: number; gone: boolean };
export type NativeSender = (platform: "ANDROID" | "IOS", token: string, m: NativeMessage) => Promise<NativeResult>;

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

// ---- Android: Firebase ---------------------------------------------------------------------------------------------

export type ServiceAccount = { project_id: string; client_email: string; private_key: string; token_uri?: string };

/** The service account file pasted in Admin; null if it is not a usable Firebase service account. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  if (!raw?.trim()) return null;
  try {
    const j = JSON.parse(raw.trim()) as Partial<ServiceAccount>;
    if (!j.project_id || !j.client_email || !j.private_key?.includes("PRIVATE KEY")) return null;
    return { project_id: j.project_id, client_email: j.client_email, private_key: j.private_key.replace(/\\n/g, "\n"), token_uri: j.token_uri };
  } catch {
    return null;
  }
}

/** The signed request Google exchanges for a one-hour access token (RS256, the messaging scope). */
export function googleAssertion(sa: ServiceAccount, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: sa.token_uri || "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 }));
  const s = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(sa.private_key);
  return `${head}.${claims}.${b64url(s)}`;
}

let googleToken: { value: string; until: number; key: string } | null = null;
async function googleAccessToken(sa: ServiceAccount): Promise<string> {
  if (googleToken && googleToken.key === sa.client_email && googleToken.until > Date.now() + 60_000) return googleToken.value;
  const res = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: googleAssertion(sa) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Google sign-in for notifications failed (${res.status})`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  googleToken = { value: j.access_token, until: Date.now() + j.expires_in * 1000, key: sa.client_email };
  return j.access_token;
}

/** The Firebase message: shown by Android even when the app is closed; tapping it opens the page in data.url. */
export function fcmBody(token: string, m: NativeMessage) {
  return { message: { token, notification: { title: m.title, body: m.body }, data: { url: m.url, tag: m.tag }, android: { priority: "HIGH", notification: { tag: m.tag.slice(0, 64), channel_id: "default", default_sound: true } } } };
}

async function sendFcm(sa: ServiceAccount, token: string, m: NativeMessage): Promise<NativeResult> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`, {
    method: "POST",
    headers: { authorization: `Bearer ${await googleAccessToken(sa)}`, "content-type": "application/json" },
    body: JSON.stringify(fcmBody(token, m)),
    signal: AbortSignal.timeout(10_000),
  });
  // 404 UNREGISTERED: the app was removed or the token replaced. 400 with "not a valid FCM registration token": never valid.
  const text = res.ok ? "" : await res.text().catch(() => "");
  const gone = res.status === 404 || /UNREGISTERED/.test(text) || (res.status === 400 && /registration token/i.test(text));
  return { status: res.status, gone };
}

// ---- iPhone: Apple Push Notification service ---------------------------------------------------------------------

export type ApnsKeys = { key: string; keyId: string; teamId: string; bundleId: string; sandbox: boolean };

/** The .p8 key as pasted (the password field may have joined its lines): rebuilt into a proper PEM. */
export function normalizeP8(raw: string): string {
  const body = raw.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)?.join("\n") ?? ""}\n-----END PRIVATE KEY-----\n`;
}

/** Apple's provider token: ES256, signed with the .p8 key, valid for up to an hour (renewed every 50 minutes). */
export function apnsJwt(k: ApnsKeys, now = Date.now()): string {
  const head = b64url(JSON.stringify({ alg: "ES256", kid: k.keyId }));
  const claims = b64url(JSON.stringify({ iss: k.teamId, iat: Math.floor(now / 1000) }));
  const sig = signRaw("sha256", Buffer.from(`${head}.${claims}`), { key: createPrivateKey(normalizeP8(k.key)), dsaEncoding: "ieee-p1363" });
  return `${head}.${claims}.${b64url(sig)}`;
}

let apnsToken: { value: string; at: number; key: string } | null = null;
const apnsAuth = (k: ApnsKeys) => {
  if (!apnsToken || apnsToken.key !== k.keyId || Date.now() - apnsToken.at > 50 * 60_000) apnsToken = { value: apnsJwt(k), at: Date.now(), key: k.keyId };
  return apnsToken.value;
};

export function apnsPayload(m: NativeMessage) {
  return { aps: { alert: { title: m.title, body: m.body }, sound: "default", "thread-id": m.tag.slice(0, 64) }, url: m.url };
}

function sendApns(k: ApnsKeys, token: string, m: NativeMessage): Promise<NativeResult> {
  return new Promise((resolve) => {
    const client = connect(k.sandbox ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com");
    const done = (r: NativeResult) => { try { client.close(); } catch { /* closed */ } resolve(r); };
    client.on("error", () => done({ status: 0, gone: false }));
    const req = client.request({
      [constants.HTTP2_HEADER_METHOD]: "POST",
      [constants.HTTP2_HEADER_PATH]: `/3/device/${token}`,
      authorization: `bearer ${apnsAuth(k)}`,
      "apns-topic": k.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "content-type": "application/json",
    });
    req.setTimeout(10_000, () => { req.close(); done({ status: 0, gone: false }); });
    let status = 0, body = "";
    req.on("response", (h) => { status = Number(h[constants.HTTP2_HEADER_STATUS]) || 0; });
    req.on("data", (c) => { body += c; });
    req.on("end", () => done({ status, gone: status === 410 || (status === 400 && /BadDeviceToken|DeviceTokenNotForTopic/.test(body)) }));
    req.on("error", () => done({ status: 0, gone: false }));
    req.end(JSON.stringify(apnsPayload(m)));
  });
}

// ---- Choosing ---------------------------------------------------------------------------------------------------

export function apnsFromEnv(env: Record<string, string | undefined>): ApnsKeys | null {
  const key = env.APNS_KEY ?? "", keyId = env.APNS_KEY_ID ?? "", teamId = env.APP_IOS_TEAM_ID ?? "", bundleId = env.APP_IOS_BUNDLE_ID ?? "";
  if (!key.includes("PRIVATE KEY") || !keyId || !teamId || !bundleId) return null;
  return { key, keyId, teamId, bundleId, sandbox: env.APNS_ENVIRONMENT === "sandbox" };
}

/** A sender for whichever platforms have keys; null when neither does. */
export function nativeSenderFromEnv(env: Record<string, string | undefined>): NativeSender | null {
  const sa = parseServiceAccount(env.FCM_SERVICE_ACCOUNT);
  const apns = apnsFromEnv(env);
  if (!sa && !apns) return null;
  return async (platform, token, m) => {
    if (platform === "ANDROID") return sa ? sendFcm(sa, token, m) : { status: 0, gone: false };
    return apns ? sendApns(apns, token, m) : { status: 0, gone: false };
  };
}
