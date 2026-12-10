/**
 * Store screenshots: App Store (6.9-inch iPhone, 1320 x 2868) and Google Play (phone, 1080 x 2160), from the live site.
 *   BASE_URL=https://yourdomain.com SESSION=<sid cookie of a signed-in sample account> node mobile/scripts/store-screenshots.cjs
 * Run from the repository root. Pages that need an account are skipped without SESSION. Writes mobile/store/screenshots/.
 */
const { chromium } = require('@playwright/test');
const B = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const SESSION = process.env.SESSION || '';
const host = new URL(B).hostname;
const pages = [
  ['01-home', '/', false],
  ['02-search', '/browse/rent', false],
  ['03-property', process.env.PROPERTY_PATH || '/browse', false], // PROPERTY_PATH=/properties/PROP-XXXXXX for your best listing
  ['04-reels', '/reels', true],
  ['06-agents', '/directory?kind=agents', false],
  ['07-messages', '/messages', true],
  ['08-saved', '/me/saved', true],
];
const sizes = [
  // App Store: 6.9-inch iPhone (1320 x 2868). Google Play: phone (1080 x 2160, within the 2:1 limit).
  { dir: 'ios-6.9', w: 440, h: 956, scale: 3, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 HousyApp/1 (ios)' },
  { dir: 'android-phone', w: 360, h: 720, scale: 3, ua: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 HousyApp/1 (android)' },
];
(async () => {
  const b = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  for (const s of sizes) {
    const ctx = await b.newContext({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: s.scale, isMobile: true, hasTouch: true, userAgent: s.ua, colorScheme: 'light', reducedMotion: 'reduce' });
    await ctx.addCookies([{ name: 'cookie_choice', value: 'essential', domain: host, path: '/' }, { name: 'intro_seen', value: '1', domain: host, path: '/' }]);
    for (const [name, path, signed] of pages) {
      if (signed && !SESSION) continue;
      await ctx.clearCookies({ name: 'sid' });
      if (signed) await ctx.addCookies([{ name: 'sid', value: SESSION, domain: host, path: '/' }]);
      const p = await ctx.newPage();
      await p.goto(B + path, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
      await p.waitForTimeout(path === '/reels' ? 3500 : 1500);
      // Store pictures show the product, not test labels or one-off prompts.
      await p.evaluate(() => {
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue && n.nodeValue.includes('[DEMO]')) n.nodeValue = n.nodeValue.replace(/\[DEMO\]\s*/g, '');
        document.querySelectorAll('.demo-strip, .cookie-banner, [data-qa="intro"], .hx-toasts, .maint-banner').forEach((e) => e.remove());
      });
      require('fs').mkdirSync('mobile/store/screenshots/' + s.dir, { recursive: true });
      await p.screenshot({ path: 'mobile/store/screenshots/' + s.dir + '/' + name + '.jpg', type: 'jpeg', quality: 88 });
      await p.close();
    }
    await ctx.close();
  }
  await b.close();
})();
