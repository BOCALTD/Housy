/**
 * The two small files that tie the phone apps to this website, so links to Housy open in the app when it is installed and
 * saved passwords are shared: Android's Digital Asset Links (/.well-known/assetlinks.json) and Apple's app-site association
 * (/.well-known/apple-app-site-association). Built from Admin → Connections → Phone apps; nothing is served until set.
 */
export function assetLinks(env: Record<string, string | undefined>) {
  const pkg = env.APP_ANDROID_PACKAGE?.trim();
  const prints = (env.APP_ANDROID_SHA256 ?? "").split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter((x) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x));
  if (!pkg || prints.length === 0) return null;
  return [{ relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"], target: { namespace: "android_app", package_name: pkg, sha256_cert_fingerprints: prints } }];
}

export function appleAssociation(env: Record<string, string | undefined>) {
  const team = env.APP_IOS_TEAM_ID?.trim(), bundle = env.APP_IOS_BUNDLE_ID?.trim();
  if (!team || !bundle) return null;
  const id = `${team}.${bundle}`;
  return {
    applinks: {
      details: [{
        appIDs: [id],
        // Every page opens in the app except the admin area, staff sign-in and the machine-to-machine addresses.
        components: [
          { "/": "/admin/*", exclude: true },
          { "/": "/auth/*", exclude: true },
          { "/": "/api/*", exclude: true },
          { "/": "/unsubscribe*", exclude: true },
          { "/": "/*" },
        ],
      }],
    },
    webcredentials: { apps: [id] },
  };
}

/** Which app (if any) a request comes from: the apps add "HousyApp/1 (android)" or "(ios)" to their browser name. */
export function appPlatformOf(userAgent: string | null | undefined): "ios" | "android" | null {
  const m = /HousyApp\/\d+ \((ios|android)\)/.exec(userAgent ?? "");
  return m ? (m[1] as "ios" | "android") : null;
}

/**
 * Apple requires digital things used inside the app (plans, boosts, promotions, message credits) to be bought with Apple's
 * own in-app purchase. Housy does not sell them in the iPhone app; they stay on sale on the website and in the Android app.
 * Real-world payments (rent, inspection fees, deposits, invoices for property services) are allowed and stay.
 */
export const IOS_NO_DIGITAL_SALES = "Plans, boosts and promotions are not sold in the iPhone app.";
