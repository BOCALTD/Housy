# Housy on Google Play and the App Store

The phone apps live in `mobile/`. They are native Android and iPhone apps that open your live Housy site, with native
notifications, the phone's share sheet, Housy links opening in the app, and an offline screen. Because the apps show the
live site, every website update reaches them at once; a new store release is only needed when something in `mobile/`
changes.

Launch the website first (docs/UBUNTU.md). The apps need the live address.

## What is already built

| Part | Where |
|---|---|
| Android project (Gradle) and iPhone project (Xcode, Swift Package Manager) | `mobile/android`, `mobile/ios` |
| One settings file: name, app ID, live address, version, build number | `mobile/app.config.json` |
| Icons, adaptive Android icon, splash screens, notification icon | generated from `mobile/assets` (`npm run assets`) |
| Offline screen | `mobile/www/offline.html` |
| Notifications: Firebase for Android, Apple's service for iPhone, sent by the Housy server | `src/lib/native-push.ts`, Admin → Connections → Phone apps |
| Links open in the app: `/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association` | built from Admin → Connections → Phone apps |
| Apple's purchase rule: plans, boosts and promotions are not sold in the iPhone app | `src/lib/app-links.ts`, billing and promotions pages |
| Automatic builds: Android APK and bundle; iPhone build, and upload to TestFlight on request | `.github/workflows/mobile.yml` ("Phone apps") |
| Store texts, reviewer notes, icon 512 px, feature graphic, screenshots | `mobile/store/` |

## 1. Accounts you need (in your company's name)

1. **Google Play Console** (play.google.com/console): one-time registration fee. As an organisation you need a D-U-N-S number
   (free from Dun & Bradstreet; it can take a couple of weeks) and a verified website.
2. **Apple Developer Program** (developer.apple.com/programs): yearly fee. Organisations need the same D-U-N-S number and
   someone with legal authority to sign for the company.
3. **Firebase** (console.firebase.google.com): free. Used to deliver notifications to Android phones.

Use a shared company email (for example apps@yourdomain.com) for all three, with two-step sign-in.

## 2. Set the app's details once

Edit `mobile/app.config.json`:

```json
{ "name": "Housy", "appId": "ng.yourcompany.housy", "url": "https://yourdomain.com", "themeColor": "#1F2125", "version": "1.0.0", "build": 1 }
```

- `appId` is permanent once the app is published. Use your own domain reversed (for example `ng.housy.app`).
- `url` is your live site.
- Raise `build` by one for every upload to a store; change `version` when you release something new to users.

Then, on a computer with Node.js:

```bash
cd mobile
npm ci
npm run sync      # applies app.config.json to both projects and copies in the plugins
npm run check     # confirms both projects are complete
```

Commit the changes. The "Phone apps" workflow builds both apps on every change in `mobile/`.

## 3. Notifications

### Android (Firebase)
1. Firebase console → Add project → Add app → Android, with the package name = `appId`.
2. Download `google-services.json`. In GitHub: Settings → Secrets and variables → Actions → New secret
   `GOOGLE_SERVICES_JSON`, paste the whole file.
3. Firebase → Project settings → Service accounts → Generate new private key. Open Housy Admin → Connections → Phone apps,
   paste the whole file into **Firebase service account**.

### iPhone (Apple)
1. Apple Developer → Certificates, Identifiers & Profiles → Identifiers → +, App ID with your bundle ID (= `appId`). Tick
   **Push Notifications** and **Associated Domains**.
2. Keys → +, tick **Apple Push Notifications service (APNs)**, download the `.p8` file (only once; keep it safe).
3. Admin → Connections → Phone apps: paste the `.p8` file into **Apple push key**, its **Key ID**, your **Apple Team ID**
   (Membership page) and the **iPhone bundle ID**. Leave the environment on Production.

Test: install the app, sign in, allow notifications, then Me → Notification settings → Send a test.

## 4. Google Play

1. **Signing key** (once, keep it forever, with a backup):
   ```bash
   keytool -genkeypair -v -keystore housy-upload.jks -alias housy-upload -keyalg RSA -keysize 2048 -validity 10000
   base64 -w0 housy-upload.jks > housy-upload.jks.b64
   ```
   GitHub secrets: `ANDROID_KEYSTORE_BASE64` (the .b64 contents), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`
   (`housy-upload`), `ANDROID_KEY_PASSWORD`.
2. GitHub → Actions → Phone apps → Run workflow. Download the `housy-android` artifact: the `.aab` is for Google Play, the
   `.apk` installs straight on a test phone.
3. Play Console → Create app (name, default language English, App, Free). Complete **Set up your app**:
   - App access: reviewer account and notes from `mobile/store/listing.md`.
   - Ads: No (Housy shows its own promoted listings, not an ad network).
   - Content rating questionnaire: a property marketplace with user chat; answer honestly.
   - Target audience: 18 and over.
   - Data safety: see part 6.
   - Government apps: No. Financial features: answer that payments for property are taken through Paystack on the website.
   - Store listing: texts from `mobile/store/listing.md`, icon `play-icon-512.png`, feature graphic
     `play-feature-graphic.png`, phone screenshots from `mobile/store/screenshots/android-phone`.
4. Testing → Internal testing → Create release → upload the `.aab`. Install from the test link and try everything.
   New personal developer accounts must run a closed test with testers for a period before production; organisation
   accounts usually do not. Play Console tells you what applies.
5. **Links open in the app:** Play Console → Test and release → App integrity → App signing. Copy both SHA-256 fingerprints
   (app signing key and upload key) into Admin → Connections → Phone apps → **Android signing fingerprints**, and the package
   name into **Android package name**. Check `https://yourdomain.com/.well-known/assetlinks.json` shows them.
6. Production → Create release → the same `.aab` → Send for review.

## 5. App Store

1. App Store Connect → Apps → + → New app: platform iOS, name, language, bundle ID, SKU (for example `housy-ios`).
2. **Automatic uploads from GitHub:** App Store Connect → Users and Access → Integrations → App Store Connect API → +, role
   **App Manager** (Admin if cloud signing asks for it). Download the key (`.p8`). GitHub secrets: `ASC_KEY_ID`,
   `ASC_ISSUER_ID`, `ASC_KEY_P8` (the file's contents), `APPLE_TEAM_ID`.
   Then Actions → Phone apps → Run workflow, tick **Upload the iPhone build**. It appears in TestFlight after processing.
   (Alternatively, on a Mac: `cd mobile && npm ci && npm run sync`, open `ios/App/App.xcodeproj` in Xcode, choose your
   team, Product → Archive → Distribute App.)
3. TestFlight: add yourself and colleagues as testers, install, try everything.
4. **Links open in the app:** Admin → Connections → Phone apps → Team ID and bundle ID; check
   `https://yourdomain.com/.well-known/apple-app-site-association`.
5. App information: category Lifestyle, age rating questionnaire (user-generated content and chat: Housy has reporting and
   blocking), privacy policy URL, App Privacy answers (part 6).
6. Version page: screenshots from `mobile/store/screenshots/ios-6.9`, texts and keywords from `mobile/store/listing.md`,
   App Review information with the reviewer account and notes, build from TestFlight → Submit for review.

### Apple's rules Housy already follows
- **Not just a website:** the app has native notifications, the share sheet, app links, an offline screen and the device
  camera, photo, microphone and location prompts with clear reasons.
- **Purchases (guideline 3.1):** paying for real-world property services (rent, inspection fees, deposits) is allowed.
  Plans, boosts, promotions and other Housy services are not sold in the iPhone app: their buttons and bank details are
  hidden there and the server refuses them. They stay on sale on the website and in the Android app. Apple's rules on
  linking to outside purchases differ by country and change; do not add links or wording that point to buying elsewhere
  without checking the current guidelines.
- **Account deletion:** Me → Privacy → Delete my account works inside the app.
- **Sign in with Apple** is only required if you add Google or Facebook sign-in; Housy uses email and password.
- **User content:** reporting, blocking and moderation are in place; mention them if asked.

## 6. Privacy answers (Data safety and App Privacy)

| Data | Collected | Why | Shared with others |
|---|---|---|---|
| Name, email, phone | Yes | Account, contact between seekers and agents | Shown to the agents and companies you contact |
| Photos and videos | Yes (when you add them) | Listings, reels, profile, chat | Shown where you post them |
| Messages | Yes | Chat between users | With the people in the chat |
| Approximate and precise location | Only when you use "near me" or share it | Search near you, sharing in chat | Only with the chat you share it to |
| ID documents | Only for verification | Identity checks | With the identity-check provider you agree to (Dojah or Youverify) |
| Payment information | Card details are entered on Paystack, not stored by Housy | Paying for property services | Paystack |
| Device push token | Yes | Notifications | Google (Firebase) and Apple deliver them |
| Crash reports | Yes, without names or emails | Fixing problems | No |

Not used for tracking or third-party advertising. Data is encrypted in transit. People can delete their account and data
in the app. Have your lawyer check these answers match the privacy policy.

## 7. After launch

- Website changes need no store release.
- Changes in `mobile/` (new plugin, icon, permission text): raise `build` (and `version` if users should see it), commit,
  run the workflow, upload, submit.
- When the apps are live, put their store addresses in Admin → Connections → Phone apps; the website footer then shows
  "Get it on Google Play" and "Download on the App Store" (hidden inside the apps).
- Retake screenshots from the live site when the design changes:
  `BASE_URL=https://yourdomain.com SESSION=<sid> PROPERTY_PATH=/properties/PROP-… node mobile/scripts/store-screenshots.cjs`.

## Checklist

- [ ] Website live on its own domain with HTTPS.
- [ ] `app.config.json` has the final app ID and live address; `npm run sync` and `npm run check` pass; committed.
- [ ] Firebase project; `GOOGLE_SERVICES_JSON` secret; service account in Admin.
- [ ] Apple App ID with Push Notifications and Associated Domains; `.p8` key, Key ID, Team ID, bundle ID in Admin.
- [ ] Android signing secrets; signed `.aab` from the workflow; internal test passed.
- [ ] App Store Connect API key secrets; TestFlight build installed and tested.
- [ ] Notifications arrive on both phones; tapping one opens the right page.
- [ ] A Housy link tapped in WhatsApp opens the app on both phones.
- [ ] iPhone app shows "not sold in the iPhone app" on plans and boosts; rent payment still works.
- [ ] Reviewer account on the live site with saved homes and a conversation.
- [ ] Store listings, screenshots from the live site, privacy answers, content rating done.
- [ ] Submitted to both stores.
