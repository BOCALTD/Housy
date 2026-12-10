import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { apnsFromEnv, apnsJwt, apnsPayload, fcmBody, googleAssertion, nativeSenderFromEnv, normalizeP8, parseServiceAccount } from "../../src/lib/native-push";
import { appleAssociation, appPlatformOf, assetLinks } from "../../src/lib/app-links";

const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

test("Firebase service account is read and signs a Google token request", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const sa = parseServiceAccount(JSON.stringify({ project_id: "housy-app", client_email: "push@housy-app.iam.gserviceaccount.com", private_key: pem.replace(/\n/g, "\\n") }));
  assert.ok(sa);
  const jwt = googleAssertion(sa, 1_700_000_000_000);
  const [h, c, s] = jwt.split(".");
  const claims = JSON.parse(b64(c).toString());
  assert.equal(claims.scope, "https://www.googleapis.com/auth/firebase.messaging");
  assert.equal(claims.exp - claims.iat, 3600);
  assert.ok(verify("RSA-SHA256", Buffer.from(`${h}.${c}`), publicKey, b64(s)));
  assert.equal(parseServiceAccount("{not json"), null);
  assert.equal(parseServiceAccount(JSON.stringify({ project_id: "x" })), null);
});

test("Apple key pasted on one line is rebuilt and signs an ES256 token", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const squashed = pem.replace(/\n/g, " ");
  assert.ok(normalizeP8(squashed).startsWith("-----BEGIN PRIVATE KEY-----\n"));
  const k = { key: squashed, keyId: "ABC123DEFG", teamId: "TEAM123456", bundleId: "com.housy.app", sandbox: false };
  const [h, c, s] = apnsJwt(k, 1_700_000_000_000).split(".");
  assert.equal(JSON.parse(b64(h).toString()).kid, "ABC123DEFG");
  assert.equal(JSON.parse(b64(c).toString()).iss, "TEAM123456");
  assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, b64(s)));
});

test("message shapes carry the page to open", () => {
  const m = { title: "New message", body: "Ada: Is it available?", url: "/messages/1", tag: "chat.message" };
  assert.equal(fcmBody("tok", m).message.data.url, "/messages/1");
  assert.equal(apnsPayload(m).url, "/messages/1");
  assert.equal(apnsPayload(m).aps.alert.title, "New message");
});

test("senders exist only for platforms with keys", () => {
  assert.equal(nativeSenderFromEnv({}), null);
  assert.equal(apnsFromEnv({ APNS_KEY: "-----BEGIN PRIVATE KEY-----x", APNS_KEY_ID: "K", APP_IOS_TEAM_ID: "T" }), null, "needs the bundle ID too");
  assert.ok(apnsFromEnv({ APNS_KEY: "-----BEGIN PRIVATE KEY-----x", APNS_KEY_ID: "K", APP_IOS_TEAM_ID: "T", APP_IOS_BUNDLE_ID: "com.housy.app", APNS_ENVIRONMENT: "sandbox" })?.sandbox);
});

test("app link files and the app's browser name", () => {
  const fp = Array(32).fill("AB").join(":");
  assert.equal(assetLinks({}), null);
  const al = assetLinks({ APP_ANDROID_PACKAGE: "com.housy.app", APP_ANDROID_SHA256: `${fp.toLowerCase()}, nonsense` });
  assert.deepEqual(al?.[0].target.sha256_cert_fingerprints, [fp]);
  const aasa = appleAssociation({ APP_IOS_TEAM_ID: "TEAM123456", APP_IOS_BUNDLE_ID: "com.housy.app" });
  assert.deepEqual(aasa?.applinks.details[0].appIDs, ["TEAM123456.com.housy.app"]);
  assert.ok(aasa?.applinks.details[0].components.some((c) => c["/"] === "/admin/*" && c.exclude));
  assert.equal(appPlatformOf("Mozilla/5.0 (iPhone) AppleWebKit HousyApp/1 HousyApp/1 (ios)"), "ios");
  assert.equal(appPlatformOf("Mozilla/5.0 (Linux; Android 15) Chrome/140 HousyApp/1 (android)"), "android");
  assert.equal(appPlatformOf("Mozilla/5.0 Safari"), null);
});
