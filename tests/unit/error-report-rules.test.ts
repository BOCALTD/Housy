import { test } from "node:test";
import assert from "node:assert/strict";
import { browserOf, cleanPath, cleanText, deviceOf, fingerprint, ignorable } from "../../src/lib/error-report-rules";

test("paths lose query strings and fold ids", () => {
  assert.equal(cleanPath("/reset?token=abc123"), "/reset");
  assert.equal(cleanPath("https://housy.ng/properties/PROP-AB12CD?x=1#top"), "/properties/:ref");
  assert.equal(cleanPath("/agents/0b9f7a2c-1111-4222-8333-944455556666/reviews"), "/agents/:id/reviews");
  assert.equal(cleanPath("/r/2/edit"), "/r/:n/edit");
  assert.equal(cleanPath("javascript:alert(1)"), "");
});

test("text loses emails and token-like strings, and is bounded", () => {
  assert.equal(cleanText("No user ada@example.com with key AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", 200), "No user [email] with key [token]");
  assert.equal(cleanText("word ".repeat(200), 500).length, 500);
});

test("device and browser read plainly", () => {
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  const pixel = "Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36";
  const win = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0";
  assert.equal(deviceOf(iphone), "Phone"); assert.equal(browserOf(iphone), "Safari on iOS");
  assert.equal(deviceOf(pixel), "Phone"); assert.equal(browserOf(pixel), "Chrome on Android");
  assert.equal(deviceOf(win), "Computer"); assert.equal(browserOf(win), "Edge on Windows");
});

test("the same failure on the same page is one report, whatever the numbers or build", () => {
  const a = fingerprint("BROWSER", "Cannot read properties of undefined (reading 'x') at 12", "TypeError\n    at Feed (https://housy.ng/_next/static/chunks/app-1.js:10:20)", "/reels");
  const b = fingerprint("BROWSER", "Cannot read properties of undefined (reading 'x') at 98", "TypeError\n    at Feed (https://housy.ng/_next/static/chunks/app-1.js:44:7)", "/reels");
  const c = fingerprint("BROWSER", "Cannot read properties of undefined (reading 'x') at 12", "TypeError\n    at Feed (https://housy.ng/_next/static/chunks/app-1.js:10:20)", "/home");
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("noise from extensions, cancelled loads and redirects is ignored", () => {
  assert.ok(ignorable("ResizeObserver loop completed with undelivered notifications."));
  assert.ok(ignorable("boom", "at x (chrome-extension://abc/content.js:1:1)"));
  assert.ok(ignorable("NEXT_REDIRECT"));
  assert.ok(!ignorable("Cannot read properties of null"));
});
