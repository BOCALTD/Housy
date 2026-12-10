"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icons";
import { Logo, LogoMark } from "./Logo";
import type { NavSection } from "@/lib/nav";
import type { SideGroup } from "./nav-types";
import { ThemeSwitch, type Theme } from "./ThemeSwitch";

export type FrameUser = { name: string; email: string; roleLabel: string; avatarUrl?: string | null; isAdmin: boolean; home?: string };

export type FrameNotice = { id: string; title: string; body: string; link: string; at: string; unread: boolean };

const TOP_LEVEL = /^\/(?:|browse|map|reels|flatmates|market|directory|me|app|admin|messages|login|join|compare|calculators|awards|blog)$/;

/** All a visitor who is not signed in needs, across the top like any website (and in the phone menu). Reels are reached by
 *  swiping left on the home page or its For you / Property reels switch. */
const GUEST_TOP: [string, string, keyof typeof Icon][] = [
  ["/", "Home", "home"], ["/browse", "Find property", "search"], ["/directory?kind=agents", "Agents", "person"], ["/directory?kind=companies", "Companies", "building"],
  ["/blog", "Blog", "book"], ["/flatmates", "Flatmates", "people"], ["/map", "Map", "map"],
];

/** Two letters from a name, skipping tags and symbols ("[DEMO] Seyi Seeker" → "SS"). */
function initials(s: string) { return s.replace(/\[[^\]]*\]/g, " ").split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "•"; }

/** The link that matches the current page best: the longest path that the page starts with (query strings must match too). */
function activeKey(path: string, search: string, sections: NavSection[]) {
  let best = "", bestLen = -1;
  for (const s of sections) for (const g of s.groups) for (const i of g.items) {
    const [h, q] = i.href.split("?");
    const pathOk = path === h || (h !== "/" && path.startsWith(h + "/"));
    const queryOk = !q || q.split("&").every((kv) => search.includes(kv));
    const len = h.length + (q ? q.length : 0);
    if (pathOk && queryOk && len > bestLen) { best = i.href; bestLen = len; }
  }
  return best;
}

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

function Groups({ groups, active, defaultOpen }: { groups: SideGroup[]; active: string; defaultOpen: boolean }) {
  return (
    <>
      {groups.filter((g) => g.items.length).map((g, gi) => {
        const holds = g.items.some((i) => i.href === active);
        return (
          <details key={g.label} className="rail-group" open={holds || (defaultOpen && gi < 2)}>
            <summary>{g.label}</summary>
            <ul>
              {g.items.map((i) => {
                const on = i.href === active;
                const Ico = i.icon ? Icon[i.icon] : null;
                return (
                  <li key={i.href}>
                    <Link href={i.href} className={`rail-link${on ? " active" : ""}`} aria-current={on ? "page" : undefined}>
                      {Ico ? <Ico /> : <span className="rail-dot" aria-hidden="true" />}
                      <span>{i.label}</span>
                      {i.badge ? <em className="rail-badge">{i.badge > 99 ? "99+" : i.badge}<span className="sr-only"> new</span></em> : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </details>
        );
      })}
    </>
  );
}

/**
 * The frame every page sits in. Signed in (the same pattern as Celia): a dark side panel with every section the person can use, a
 * sticky top bar with Back, search, the notification bell and the profile, and on phones a drawer plus a bottom tab bar.
 * A visitor who is not signed in gets an ordinary website header instead: the logo, a few main links, More, Sign in and
 * Join free; the side panel is only the slide-out menu on smaller screens.
 * Everything still works before (or without) the page's script: the menu opens through #rail, and the bell and Back are
 * ordinary links.
 */
export function Frame({ sections: sectionsIn, user, notices: noticesIn, unreadNotices: unreadIn, unreadMessages, markAllRead, markNoticeRead, collapsed = false, theme = "system", children }: {
  sections: NavSection[]; user: FrameUser | null; notices: FrameNotice[]; unreadNotices: number; unreadMessages: number; collapsed?: boolean; theme?: Theme;
  markAllRead: (form: FormData) => Promise<void>; markNoticeRead: (id: string) => Promise<void>; children: React.ReactNode;
}) {
  const path = usePathname() ?? "/";
  const search = useSearchParams()?.toString() ?? "";
  const [open, setOpen] = useState(false);
  const [bell, setBell] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);
  // The bell's count and list are live: the layout's figures are only where they start. Opening a notice takes it off at
  // once; the server is asked again after each page change, every half minute and on coming back to the tab, so new
  // notices add to the count and ones read elsewhere come off it.
  const [notices, setNotices] = useState(noticesIn);
  const [unreadNotices, setUnread] = useState(unreadIn);
  useEffect(() => { setNotices(noticesIn); setUnread(unreadIn); }, [noticesIn, unreadIn]);
  const refreshNotices = useCallback(async () => {
    if (!user || document.hidden) return;
    try {
      const r = await fetch("/api/notifications/summary", { cache: "no-store" });
      if (!r.ok) return;
      const j = (await r.json()) as { unread: number; recent: FrameNotice[] };
      setUnread(j.unread); setNotices(j.recent);
    } catch { /* offline for a moment: the next check catches up */ }
  }, [user]);
  useEffect(() => {
    if (!user) return;
    const id = window.setInterval(() => void refreshNotices(), 30_000);
    const vis = () => { if (!document.hidden) void refreshNotices(); };
    const ev = () => void refreshNotices();
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("housy:notices", ev);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", vis); window.removeEventListener("housy:notices", ev); };
  }, [user, refreshNotices]);
  const firstPath = useRef(true);
  // A moment after each page change (so a notice just opened has been marked read first).
  useEffect(() => { if (firstPath.current) { firstPath.current = false; return; } const t = setTimeout(() => void refreshNotices(), 700); return () => clearTimeout(t); }, [path, search, refreshNotices]);
  const openNotice = (n: FrameNotice) => {
    setBell(false);
    if (n.unread) { setNotices((all) => all.map((x) => (x.id === n.id ? { ...x, unread: false } : x))); setUnread((c) => Math.max(0, c - 1)); void markNoticeRead(n.id).then(() => window.dispatchEvent(new Event("housy:notices"))); }
  };
  // The side menu's Notifications badge shows the same live count.
  const sections = useMemo(() => sectionsIn.map((sec) => ({ ...sec, groups: sec.groups.map((g) => ({ ...g, items: g.items.map((i) => (i.href === "/me/notifications" ? { ...i, badge: unreadNotices } : i)) })) })), [sectionsIn, unreadNotices]);
  const guest = !user;
  // Visitors always get the website header. Signed-in people keep their side menu everywhere except the homepage and the
  // reels feed beside it (the two screens of the "For you / Property reels" switch, both full width).
  const site = guest || path === "/" || path === "/reels";
  const home = user?.home ?? "/me";
  // Wide screens: the side menu folds to a strip of icons and back; remembered in a cookie so the next page starts the same way.
  const [mini, setMini] = useState(collapsed);
  const fold = (v: boolean) => { setMini(v); document.cookie = `rail=${v ? "mini" : "full"}; path=/; max-age=31536000; samesite=lax`; };
  const guestOn = (href: string) => href === "/" ? (pending ? pending.path === "/" : path === "/") : href === active || (href === "/browse" && (path.startsWith("/properties") || path === "/browse")) || (href === "/flatmates" && path.startsWith("/flatmates"));
  const [pending, setPending] = useState<{ path: string; search: string } | null>(null);
  const active = pending ? activeKey(pending.path, pending.search, sections) || activeKey(path, search, sections) : activeKey(path, search, sections);
  const current = sections.flatMap((s) => s.groups.flatMap((g) => g.items)).find((i) => i.href === active);
  const showBack = !TOP_LEVEL.test(path);
  const parent = path.split("/").slice(0, -1).join("/") || "/";

  // A click on a link inside the site starts the "on its way" state; arriving at the new page ends it.
  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const u = new URL(a.href, location.href);
      if (u.origin !== location.origin || (u.pathname === location.pathname && u.search === location.search)) return;
      if (/^\/(api|c\/|r\/)/.test(u.pathname) || /\.(pdf|xml|csv|zip)$/i.test(u.pathname)) return;
      setPending({ path: u.pathname, search: u.search.replace(/^\?/, "") });
    };
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, []);
  useEffect(() => { setPending(null); }, [path, search]);
  useEffect(() => { if (!pending) return; const t = setTimeout(() => setPending(null), 12000); return () => clearTimeout(t); }, [pending]);
  // Coming from the homepage into the rest of the site, the side menu slides in instead of appearing at once.
  const wasSite = useRef(site);
  const [railEnter, setRailEnter] = useState(false);
  useEffect(() => {
    if (wasSite.current && !site) { setRailEnter(true); const t = setTimeout(() => setRailEnter(false), 500); wasSite.current = site; return () => clearTimeout(t); }
    wasSite.current = site;
  }, [site]);
  useEffect(() => { setOpen(false); setBell(false); if (location.hash === "#rail") history.replaceState(null, "", location.pathname + location.search); }, [path, search]);
  useEffect(() => {
    document.body.classList.toggle("no-scroll", open);
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open]);
  useEffect(() => {
    if (!bell) return;
    const out = (e: MouseEvent) => { if (bellRef.current && !bellRef.current.contains(e.target as Node)) setBell(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setBell(false); };
    document.addEventListener("mousedown", out); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", k); };
  }, [bell]);

  const tabs = [
    { href: "/", label: "Home", icon: Icon.home, on: path === "/" },
    { href: "/browse", label: "Find", icon: Icon.search, on: path.startsWith("/browse") || path.startsWith("/properties") || path === "/map" },
    { href: "/reels", label: "Reels", icon: Icon.play, on: path.startsWith("/reels") },
    { href: user ? "/messages" : "/flatmates", label: user ? "Chats" : "Flatmates", icon: user ? Icon.chat : Icon.people, on: user ? path.startsWith("/messages") : path.startsWith("/flatmates"), badge: user ? unreadMessages : 0 },
    { href: user ? "/me" : "/login", label: user ? "Me" : "Sign in", icon: Icon.person, on: path.startsWith("/me") || path === "/login" },
  ];

  // The staff sign-in stands alone: no side menu, no name, nothing from whoever else is signed in on this device.
  if (path.startsWith("/auth/")) return <div className="frame-bare">{children}</div>;
  return (
    <div className={`frame${site ? " guest site" : ""}${!site && mini ? " mini" : ""}${open ? " drawer-open" : ""}${railEnter ? " rail-enter" : ""}`}>
      <aside className="rail" id="rail" aria-label="Main menu">
        <div className="rail-head">
          <Link href="/" className="rail-logo" aria-label="Housy home"><span className="rail-logo-full"><Logo height={30} tone="light" /></span><span className="rail-logo-mark"><LogoMark size={36} tile /></span></Link>
          {site ? null : (
            <button type="button" className="rail-fold" onClick={() => fold(!mini)} aria-label={mini ? "Show the full menu" : "Fold the menu to icons"} aria-expanded={!mini} title={mini ? "Show the full menu" : "Fold the menu"}>
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" />{mini ? <path d="m13 10 2 2-2 2" /> : <path d="m16 10-2 2 2 2" />}</svg>
            </button>
          )}
          <a href="#" className="rail-close" aria-label="Close menu" onClick={(e) => { e.preventDefault(); setOpen(false); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </a>
        </div>
        <form action="/browse" className="rail-search" role="search">
          <Icon.search />
          <input name="q" type="search" placeholder="Search area, estate or street" aria-label="Search property" enterKeyHint="search" />
        </form>
        {site ? (
          <nav className="rail-nav" aria-label="Sections">
            <ul className="rail-guest-list">
              {user ? <li><Link href={home} className="rail-link rail-account"><Icon.person /><span>My account</span></Link></li> : null}
              {GUEST_TOP.map(([href, label, ico]) => {
                const I = Icon[ico]; const on = guestOn(href);
                return <li key={href}><Link href={href} className={`rail-link${on ? " active" : ""}`} aria-current={on ? "page" : undefined}><I /><span>{label}</span></Link></li>;
              })}
            </ul>
          </nav>
        ) : (
          <>
            <nav className="rail-nav rail-nav-full" aria-label="Sections">
              {sections.map((s, si) => (
                <div key={s.key} className={`rail-section rail-${s.key}`}>
                  {si > 0 ? <p className="rail-section-label">{s.label}</p> : null}
                  <Groups groups={s.groups} active={active} defaultOpen={s.key === "explore"} />
                </div>
              ))}
            </nav>
            <nav className="rail-nav rail-nav-mini" aria-label="Sections (icons)">
              {sections.map((s) => (
                <ul key={s.key} className="mini-list">
                  {s.groups.flatMap((g) => g.items).map((i) => {
                    const on = i.href === active; const I = i.icon ? Icon[i.icon] : null;
                    return (
                      <li key={i.href}>
                        <Link href={i.href} className={`mini-link${on ? " active" : ""}`} aria-current={on ? "page" : undefined} aria-label={i.label} title={i.label}>
                          {I ? <I /> : <span className="mini-letter" aria-hidden="true">{i.label.slice(0, 1)}</span>}
                          {i.badge ? <em className="mini-badge" aria-hidden="true" /> : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ))}
            </nav>
          </>
        )}
        <div className="rail-foot">
          {user ? (
            <Link href="/me/settings" className="rail-me">
              <span className="avatar" aria-hidden="true" data-initials={user.avatarUrl ? undefined : initials(user.name)}>{user.avatarUrl ? <img src={user.avatarUrl} alt="" /> : null}</span>
              <span className="rail-me-text"><strong>{user.name}</strong><span>{user.roleLabel}</span></span>
              <Icon.gear />
            </Link>
          ) : (
            <div className="rail-guest">
              <Link className="btn primary" href="/login">Sign in</Link>
              <Link className="rail-join" href="/join">New here? Create a free account</Link>
            </div>
          )}
        </div>
      </aside>
      <a href="#" className="frame-scrim" aria-label="Close the menu" tabIndex={-1} onClick={(e) => { e.preventDefault(); setOpen(false); }} />

      <div className={`frame-main${pending ? " is-loading" : ""}`} aria-busy={pending ? true : undefined}>
        <div className={`nav-progress${pending ? " on" : ""}`} aria-hidden="true" />
        <header className={`bar topbar${site ? " guest-bar" : ""}`}>
          <a href="#rail" className="bar-btn menu-btn" aria-label="Open menu" aria-expanded={open} onClick={(e) => { e.preventDefault(); setOpen(true); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M4 7h16M4 12h10M4 17h16" /></svg>
          </a>
          <Link href="/" className="bar-mark" aria-label="Housy home"><LogoMark size={34} tile /></Link>
          {site ? <Link href="/" className="guest-logo" aria-label="Housy home"><Logo height={30} /></Link> : null}
          {site ? (
            <nav className="topnav" aria-label="Main">
              {GUEST_TOP.map(([href, label]) => {
                const on = guestOn(href);
                return <Link key={href} href={href} className={on ? "on" : ""} aria-current={on ? "page" : undefined}>{label}</Link>;
              })}
            </nav>
          ) : null}
          {showBack ? (
            <a href={parent} className="bar-btn bar-back" aria-label="Go back" onClick={(e) => {
              if (window.history.length > 1 && document.referrer.startsWith(location.origin)) { e.preventDefault(); window.history.back(); }
            }}>
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
              <span>Back</span>
            </a>
          ) : null}
          {site ? null : <p className="bar-title">{current?.label ?? ""}</p>}
          <div className="bar-spacer" />
          <form action="/browse" className="bar-search" role="search">
            <Icon.search />
            <input name="q" type="search" placeholder="Search Lekki, Wuse 2, Ikeja GRA…" aria-label="Search property" enterKeyHint="search" />
          </form>
          <ThemeSwitch initial={theme} />
          {user ? (
            <div className="bell" ref={bellRef}>
              <a href="/me/notifications" className="bar-btn bell-btn" aria-label={`Notifications${unreadNotices ? `, ${unreadNotices} unread` : ""}`} aria-expanded={bell}
                onClick={(e) => { e.preventDefault(); setBell((b) => !b); }}>
                <Icon.bell />
                {unreadNotices ? <span className="bell-count" aria-hidden="true">{unreadNotices > 99 ? "99+" : unreadNotices}</span> : null}
              </a>
              {bell ? (
                <div className="bell-panel" role="dialog" aria-label="Notifications">
                  <div className="bell-head">
                    <strong>Notifications</strong>
                    {unreadNotices ? <form action={markAllRead} onSubmit={() => { setNotices((all) => all.map((x) => ({ ...x, unread: false }))); setUnread(0); }}><button type="submit" className="link-btn">Mark all as read</button></form> : null}
                  </div>
                  {notices.length ? (
                    <ul className="bell-list">
                      {notices.map((n) => (
                        <li key={n.id} className={n.unread ? "unread" : "read"}>
                          <Link href={n.link && n.link.startsWith("/") ? n.link : "/me/notifications"} onClick={() => openNotice(n)} aria-label={`${n.unread ? "Unread: " : ""}${n.title}`}>
                            <span className="bell-text"><strong>{n.title}</strong>{n.body ? <span>{n.body}</span> : null}<time>{ago(n.at)}</time></span>
                            <span className="bell-dot" aria-hidden="true" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="bell-empty">You are all caught up. New messages, inspection updates and offers will show here.</p>}
                  <Link href="/me/notifications" className="bell-all" onClick={() => setBell(false)}>See all notifications</Link>
                </div>
              ) : null}
            </div>
          ) : null}
          {user && site ? <Link href={home} className="btn small bar-signin bar-account">My account</Link> : null}
          {user ? (
            <Link href="/me/settings" className="bar-avatar" aria-label="Your profile and settings">
              <span className="avatar" aria-hidden="true" data-initials={user.avatarUrl ? undefined : initials(user.name)}>{user.avatarUrl ? <img src={user.avatarUrl} alt="" /> : null}</span>
            </Link>
          ) : (
            <>
              <Link href="/login" className="btn small bar-signin bar-login">Sign in</Link>
              <Link href="/join" className="btn primary small bar-signin">Join free</Link>
            </>
          )}
        </header>
        {children}
      </div>

      <nav className="tabbar" aria-label="Quick links">
        {tabs.map((t) => (
          <Link key={t.label} href={t.href} className={t.on ? "on" : ""} aria-current={t.on ? "page" : undefined}>
            <t.icon />
            <span>{t.label}</span>
            {t.badge ? <em aria-label={`${t.badge} unread`}>{t.badge > 9 ? "9+" : t.badge}</em> : null}
          </Link>
        ))}
      </nav>
    </div>
  );
}
