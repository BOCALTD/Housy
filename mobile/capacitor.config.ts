import type { CapacitorConfig } from "@capacitor/cli";
import app from "./app.config.json";

/**
 * Housy's phone app is a native shell that opens the live Housy site (app.config.json → url), so every website update
 * reaches the app at once without a store release. The native parts are push notifications, sharing, the Android back
 * button, app links, the splash screen and the status bar. If the site cannot be reached, the bundled offline page shows.
 */
const host = new URL(app.url).host;

const config: CapacitorConfig = {
  appId: app.appId,
  appName: app.name,
  webDir: "www",
  server: {
    url: app.url,
    // Pages on Housy's own domain stay inside the app; anything else (Paystack checkout, maps, WhatsApp) opens outside.
    allowNavigation: [host, `www.${host}`],
    errorPath: "offline.html",
    androidScheme: "https",
  },
  // Lets the website know it is inside the app ("HousyApp/1 (android)" or "(ios)"), to use native sharing and push and to
  // follow each store's rules.
  appendUserAgent: "HousyApp/1",
  android: { appendUserAgent: "HousyApp/1 (android)", allowMixedContent: false, backgroundColor: app.themeColor },
  ios: { appendUserAgent: "HousyApp/1 (ios)", contentInset: "automatic", backgroundColor: app.themeColor },
  plugins: {
    SplashScreen: { launchShowDuration: 1200, launchAutoHide: true, backgroundColor: app.themeColor, showSpinner: false, androidScaleType: "CENTER_CROP" },
    StatusBar: { style: "DARK", backgroundColor: app.themeColor, overlaysWebView: false },
    PushNotifications: { presentationOptions: ["badge", "sound", "alert"] },
  },
};

export default config;
