import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Behind nginx the app listens on 127.0.0.1, so a redirect built from the request's own address sends people to
// "localhost" and every shared link breaks. Redirects use siteOrigin() (the configured public address) instead.
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : []; });
}

test("no redirect is built from the request's own address", () => {
  const bad = files("src").filter((f) => /redirect\(\s*new URL\([^)]*,\s*(req|request)\.url\s*\)/.test(readFileSync(f, "utf8")));
  assert.deepEqual(bad, []);
});

test("link-preview cards are JPEG, small enough for WhatsApp", () => {
  const card = readFileSync("src/lib/share-card.tsx", "utf8");
  assert.match(card, /jpeg\(/);
  for (const f of files("src/app").filter((f) => f.endsWith("opengraph-image.tsx"))) {
    assert.match(readFileSync(f, "utf8"), /contentType = "image\/jpeg"/, f);
  }
});
