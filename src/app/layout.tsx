import { DemoStrip } from "@/components/DemoStrip";
import { Suspense } from "react";
import { cookies, headers } from "next/headers";
import { maintenanceNow } from "@/lib/services/maintenance-mode";
import { openDuringMaintenance } from "@/lib/site-maintenance-rules";
import { MaintenanceBanner, MaintenancePage } from "@/components/MaintenanceNotice";
import { AppToaster, UrlToasts } from "@/components/Toasts";
import ErrorReporter from "@/components/ErrorReporter";
import AppBridge from "@/components/AppBridge";
import { KeepScroll } from "@/components/KeepScroll";
import "./globals.css";
import "./polish.css";
import "./home.css";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { getSession } from "@/lib/auth";
import { unreadCount } from "@/lib/services/notifications";
import { unreadConversationCount } from "@/lib/services/messaging";
import { asPerson } from "@/lib/services/collab";
import { feedbackDue } from "@/lib/services/feedback";
import { PLATFORM_NAME } from "@/lib/labels";
import { snoozeAction } from "./feedback/actions";
import { acceptLegalAction } from "./legal-actions";
import { needsConsent } from "@/lib/services/legal-pages";
import { NavigationLoader } from "@/components/NavigationLoader";
import { BackToTop } from "@/components/BackToTop";
import { SiteFooter } from "@/components/SiteFooter";
import { CompareBar } from "@/components/Compare";
import { ServiceWorker } from "@/components/Pwa";
import { ConfirmHost } from "@/components/Confirm";
import { CookieNotice } from "@/components/CookieNotice";
import { LiveChat } from "@/components/LiveChat";
import { liveChatPlaceOf, platformConfig } from "@/lib/services/platform-config";
import { Frame, type FrameNotice } from "@/components/Frame";
import { getMember } from "@/lib/auth";
import { ROLE_LABELS, can } from "@/lib/permissions";
import { myNotifications } from "@/lib/services/notifications";
import { asCompany, pendingIncoming } from "@/lib/services/collab";
import { portalCount } from "@/lib/services/portals";
import { providerOrgCount } from "@/lib/services/verification-network";
import { waitingFlatmateRequests } from "@/lib/services/flatmates";
import { accountSection, adminSection, exploreSection, workspaceSection, type NavSection } from "@/lib/nav";
import { markAllNoticesReadAction, markNoticeReadAction } from "./frame-actions";
import { avatarUrlFor } from "@/lib/services/profile";
import { AssistantLauncher } from "@/components/AssistantLauncher";
import { STARTERS } from "@/lib/assistant-knowledge";
import { BootLoader } from "@/components/BootLoader";
import { HydrationFlag } from "@/components/HydrationFlag";
import { AmountFormat } from "@/components/AmountFormat";
import { FirstVisitIntro } from "@/components/FirstVisitIntro";
import "./intro.css";
import "./frame.css";
import "./chat.css";
import "./features.css";
import "./alive.css";
import "./calm.css";
import "./vp.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"),
  title: { default: PLATFORM_NAME, template: `%s · ${PLATFORM_NAME}` },
  description: "Find verified homes, land and commercial property in Nigeria, book inspections safely, and manage rent, tenants and documents in one place.",
  applicationName: PLATFORM_NAME,
  keywords: ["property in Nigeria", "houses for rent in Lagos", "land for sale", "verified agents", "flatmates", "property management"],
  openGraph: {
    type: "website", siteName: PLATFORM_NAME, locale: "en_NG", url: "/", title: `${PLATFORM_NAME}: find property you can trust`,
    description: "Verified companies and agents, inspections booked safely, and rent and documents in one place.",
  },
  twitter: { card: "summary_large_image", title: `${PLATFORM_NAME}: find property you can trust`, description: "Verified companies and agents, inspections booked safely, and rent and documents in one place." },
  appleWebApp: { capable: true, title: PLATFORM_NAME, statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
    { media: "(prefers-color-scheme: dark)", color: "#111214" },
  ],
};

/** What the frame needs for a signed-in person: counts for the badges, the latest notices for the bell, and their company role. */
async function frameData(uid: string, inCompany: boolean) {
  const zero = () => 0;
  const [unread, unreadMsgs, rate, notes, incoming, portals, flatmateWaiting, member, providers] = await Promise.all([
    unreadCount(uid).catch(zero), unreadConversationCount(asPerson(uid)).catch(zero), feedbackDue(uid).catch(() => false),
    myNotifications(uid, 8).catch(() => []), pendingIncoming(asPerson(uid)).catch(zero), portalCount(uid).catch(zero),
    waitingFlatmateRequests(uid).catch(zero), inCompany ? getMember().catch(() => null) : Promise.resolve(null),
    providerOrgCount(uid).catch(zero),
  ]);
  const avatarUrl = await avatarUrlFor(uid).catch(() => null);
  return { unread, unreadMsgs, rate, notes, incoming, portals, flatmateWaiting, member, avatarUrl, providers };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  const uid = session?.user.id;
  const zero = () => 0;
  const d = uid ? await frameData(uid, !!session?.companyId) : null;
  const unread = d?.unread ?? 0, unreadMsgs = d?.unreadMsgs ?? 0, rate = d?.rate ?? false, member = d?.member ?? null;
  const incoming = d?.incoming ?? 0, portals = d?.portals ?? 0, flatmateWaiting = d?.flatmateWaiting ?? 0, notes = d?.notes ?? [];
  const sections: NavSection[] = [exploreSection()];
  if (session) sections.push(accountSection({ incoming, portals, flatmateWaiting, unreadMessages: unreadMsgs, unreadNotices: unread, providers: d?.providers ?? 0 }));
  if (member) {
    const companyIncoming = can(member.role, "collab.view") ? await pendingIncoming(asCompany(member)).catch(zero) : 0;
    sections.push({ ...workspaceSection(member.role, companyIncoming), label: `Workspace · ${member.companyName}` });
  }
  if (session?.user.isPlatformAdmin) sections.push(adminSection());
  const notices: FrameNotice[] = notes.map((n) => ({ id: n.id, title: n.title, body: n.body.slice(0, 140), link: n.link, at: n.createdAt.toISOString(), unread: !n.readAt }));
  const user = session ? {
    name: session.user.name, email: session.user.email, isAdmin: session.user.isPlatformAdmin, avatarUrl: d?.avatarUrl ?? null,
    roleLabel: member ? `${ROLE_LABELS[member.role]} · ${member.companyName}` : session.user.isPlatformAdmin ? "Platform administrator" : "Personal account",
    home: member ? "/app" : session.user.isPlatformAdmin ? "/admin" : "/me",
  } : null;
  const jar = await cookies();
  const path = (await headers()).get("x-housy-path") ?? "";
  const maint = await maintenanceNow().catch(() => ({ phase: "none" as const, window: null }));
  const closed = maint.phase === "active" && !!maint.window && !session?.user.isPlatformAdmin && !openDuringMaintenance(path);
  const showBanner = !!maint.window && (maint.phase === "notice" || (maint.phase === "active" && !closed));
  const railMini = jar.get("rail")?.value === "mini";
  // Updated terms or privacy policy (a material change in effect): ask once, on every page but the legal pages themselves.
  const agreeAgain = uid && !path.startsWith("/legal") ? await needsConsent(uid).catch(() => false) : false;
  // Live chat (Admin → Settings), where the administrator chose to show it; never on admin pages or while the site is closed.
  const lc = (await platformConfig().catch(() => null))?.liveChat;
  const place = liveChatPlaceOf(path);
  const chat = lc && lc.provider !== "none" && place && lc.places.includes(place) && !closed ? { provider: lc.provider as "tawk" | "crisp" | "tidio" | "intercom", id: lc.id } : null;
  const themeCookie = jar.get("theme")?.value;
  const theme: "light" | "dark" | "system" = themeCookie === "light" || themeCookie === "dark" ? themeCookie : "system";
  return (
    <html lang="en-NG" data-scroll-behavior="smooth" suppressHydrationWarning data-theme={theme === "system" ? undefined : theme}>
      <head>
        {/* Says so on screen if the app's scripts never start (public/health.js). */}
        <script src="/health.js" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700&family=Instrument+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap"
        />
      </head>
      <body>
        <a className="skip-link" href="#main">Skip to main content</a>
        <HydrationFlag />
        <ErrorReporter />
        <AppBridge signedIn={!!session} />
        <AmountFormat />
        <BootLoader />
        <Suspense fallback={null}><FirstVisitIntro signedIn={!!session} name={PLATFORM_NAME} /></Suspense>
        <DemoStrip />
        <AppToaster />
        <ConfirmHost />
        <CookieNotice />
        {chat ? <LiveChat provider={chat.provider} id={chat.id} visitor={session ? { name: session.user.name, email: session.user.email } : null} /> : null}
        <Suspense fallback={null}><UrlToasts /></Suspense>
        {closed && maint.window ? <MaintenancePage window={maint.window} name={PLATFORM_NAME} /> : (<>
        {showBanner && maint.window ? <MaintenanceBanner window={maint.window} active={maint.phase === "active"} /> : null}
        <Frame sections={sections} user={user} notices={notices} unreadNotices={unread} unreadMessages={unreadMsgs} markAllRead={markAllNoticesReadAction} markNoticeRead={markNoticeReadAction} collapsed={railMini} theme={theme}>
          {agreeAgain ? (
            <aside className="rate-banner legal-banner" aria-label="Updated terms">
              <div className="wrap">
                <span>We have updated our <Link href="/legal/terms">Terms of use</Link> and <Link href="/legal/privacy">Privacy policy</Link>. Please read what changed and agree to keep using {PLATFORM_NAME}.</span>
                <span className="row">
                  <form action={acceptLegalAction}><input type="hidden" name="back" value={path} /><button className="btn primary" type="submit">I agree</button></form>
                  <Link className="btn" href="/legal/terms">Read the changes</Link>
                </span>
              </div>
            </aside>
          ) : null}
          {rate ? (
            <aside className="rate-banner" aria-label="Rate the platform">
              <div className="wrap">
                <span>How is {PLATFORM_NAME} serving you? Tell us what to improve.</span>
                <span className="row">
                  <Link className="btn primary" href="/feedback">Rate now</Link>
                  <form action={snoozeAction}><button className="btn" type="submit">Remind me later</button></form>
                </span>
              </div>
            </aside>
          ) : null}
          <NavigationLoader />
          <BackToTop />
          <ServiceWorker />
          <CompareBar />
          <main id="main" tabIndex={-1}>
            <div className="wrap">{children}</div>
          </main>
          <SiteFooter />
        </Frame>
        <AssistantLauncher name={session?.user.name ?? null} workspace={!!member && can(member.role, "ai.use")} starters={member && can(member.role, "ai.use") ? STARTERS.workspace : STARTERS.public} />
        </>)}
        <Suspense fallback={null}><KeepScroll /></Suspense>
      </body>
    </html>
  );
}
