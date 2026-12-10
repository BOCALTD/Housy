#!/usr/bin/env node
/** Checks the app projects are complete before a build: run in CI and by `npm run check`. Exits 1 with plain reasons. */
import { existsSync, readFileSync } from "node:fs";

const app = JSON.parse(readFileSync(new URL("../app.config.json", import.meta.url), "utf8"));
const host = new URL(app.url).host;
const read = (p) => readFileSync(p, "utf8");
const fails = [];
const need = (ok, why) => { if (!ok) fails.push(why); };

const plist = read("ios/App/App/Info.plist");
for (const k of ["NSCameraUsageDescription", "NSPhotoLibraryUsageDescription", "NSMicrophoneUsageDescription", "NSLocationWhenInUseUsageDescription"]) need(plist.includes(`<key>${k}</key>`), `iPhone: ${k} (why the app asks) is missing`);
need(plist.includes("<key>ITSAppUsesNonExemptEncryption</key>"), "iPhone: export-compliance answer missing");
const ent = read("ios/App/App/App.entitlements");
need(ent.includes(`applinks:${host}`), "iPhone: app links are not set to the site's address (run npm run configure)");
need(ent.includes("aps-environment"), "iPhone: push notifications entitlement missing");
need(read("ios/App/App.xcodeproj/project.pbxproj").includes(`PRODUCT_BUNDLE_IDENTIFIER = ${app.appId};`), "iPhone: bundle ID does not match app.config.json (run npm run configure)");
need(read("ios/App/App/AppDelegate.swift").includes("capacitorDidRegisterForRemoteNotifications"), "iPhone: push token hand-over missing in AppDelegate");
need(existsSync("ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"), "iPhone: app icon missing (run npm run assets)");

const manifest = read("android/app/src/main/AndroidManifest.xml");
need(manifest.includes('android:autoVerify="true"'), "Android: app links intent filter missing");
need(manifest.includes("POST_NOTIFICATIONS"), "Android: notification permission missing");
need(manifest.includes("default_notification_icon"), "Android: notification icon missing");
need(existsSync("android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png"), "Android: launcher icon missing (run npm run assets)");
need(read("android/app/build.gradle").includes("appConfig.appId"), "Android: build does not read app.config.json");

const off = read("www/offline.html");
need(off.includes(JSON.stringify(app.url)), "Offline page does not point at the site (run npm run configure)");

if (fails.length) { console.error("App projects are not ready:\n- " + fails.join("\n- ")); process.exit(1); }
console.log(`App projects ready: ${app.name} ${app.version} (${app.build}), ${app.appId}, ${app.url}`);
