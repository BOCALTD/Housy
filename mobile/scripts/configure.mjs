#!/usr/bin/env node
/**
 * Applies mobile/app.config.json to the native projects, so the app's name, id, web address and version are set in one place.
 * Android reads the file itself when it builds; this updates the iPhone project and the Android strings. Run by `npm run sync`.
 */
import { readFileSync, writeFileSync } from "node:fs";

const app = JSON.parse(readFileSync(new URL("../app.config.json", import.meta.url), "utf8"));
const problems = [];
if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(app.appId)) problems.push("appId must look like com.yourcompany.housy (lower case, dots)");
let host = "";
try { const u = new URL(app.url); if (u.protocol !== "https:") throw new Error(); host = u.host; } catch { problems.push("url must be your live site, starting with https://"); }
if (!/^\d+\.\d+\.\d+$/.test(app.version)) problems.push("version must look like 1.0.0");
if (!Number.isInteger(app.build) || app.build < 1) problems.push("build must be a whole number from 1 (raise it for every store upload)");
if (!app.name || app.name.length > 30) problems.push("name must be 1 to 30 characters");
if (problems.length) { console.error("app.config.json:\n- " + problems.join("\n- ")); process.exit(1); }

const edit = (path, fn) => { const before = readFileSync(path, "utf8"); const after = fn(before); if (after !== before) writeFileSync(path, after); };
const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

edit("ios/App/App.xcodeproj/project.pbxproj", (s) => s
  .replace(/PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/g, `PRODUCT_BUNDLE_IDENTIFIER = ${app.appId};`)
  .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${app.version};`)
  .replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${app.build};`));
edit("ios/App/App/Info.plist", (s) => s.replace(/(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/, `$1${xml(app.name)}$2`));
edit("ios/App/App/App.entitlements", (s) => s
  .replace(/<string>applinks:[^<]*<\/string>/, `<string>applinks:${host}</string>`)
  .replace(/<string>webcredentials:[^<]*<\/string>/, `<string>webcredentials:${host}</string>`));
edit("android/app/src/main/res/values/strings.xml", (s) => s
  .replace(/(<string name="package_name">)[^<]*(<\/string>)/, `$1${app.appId}$2`)
  .replace(/(<string name="custom_url_scheme">)[^<]*(<\/string>)/, `$1${app.appId}$2`));
edit("www/offline.html", (s) => s.replace(/window\.HOUSY_URL \|\| "[^"]*"|window\.HOUSY_URL \|\| "\/"/, `window.HOUSY_URL || ${JSON.stringify(app.url)}`));

console.log(`Configured ${app.name} (${app.appId}) ${app.version} build ${app.build} for ${app.url}`);
if (host.endsWith(".example")) console.warn("Note: url is still the placeholder. Set it to your live site before building for the stores.");
