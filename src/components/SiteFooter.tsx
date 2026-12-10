import Link from "next/link";
import { PLATFORM_NAME } from "@/lib/labels";
import { Logo } from "./Logo";
import { InstallButton } from "./Pwa";
import { envNow } from "@/lib/runtime-env";

const COLS: { title: string; links: [string, string][] }[] = [
  { title: "Explore", links: [["/?purpose=SALE", "Buy property"], ["/?purpose=RENT", "Rent property"], ["/?purpose=LEASE", "Lease property"], ["/map", "Map search"], ["/flatmates", "Find a flatmate"], ["/reels", "Property reels"], ["/completed", "Recently completed"], ["/compare", "Compare properties"], ["/calculators", "Property calculators"], ["/market", "Market prices"]] },
  { title: "Professionals", links: [["/directory?kind=companies", "Companies"], ["/directory?kind=agents", "Agents"], ["/directory?kind=developers", "Developers"], ["/awards", "Top agents"], ["/join?as=company", "Register a company"], ["/join?as=agent", "Join as an agent"], ["/verification-partners", "Become a verification partner"], ["/verification/request", "Verify a property"], ["/verification/check", "Check a verification report"], ["/pricing", "Plans and pricing"], ["/api/v1/openapi", "Developer API"]] },
  { title: "Help", links: [["/how-it-works", "How it works"], ["/blog", "Blog and guides"], ["/?intro=1", "Welcome tour"], ["/trust", "Trust and Safety Centre"], ["/safety", "Safety and verification"], ["/faq", "Questions and answers"], ["/reviews", "Reviews"], ["/support", "Contact and support"]] },
  { title: "Earn and share", links: [["/referrals", "Refer and earn"], ["/vacancies", "Report a vacancy"], ["/about", "About us"], ["/support", "Partner with us"]] },
  { title: "Legal", links: [["/legal/terms", "Terms of use"], ["/legal/privacy", "Privacy policy"], ["/legal/cookies", "Cookie notice"], ["/legal/community", "Community guidelines"], ["/legal/delete-account", "Delete your account"]] },
];

export function SiteFooter() {
  const year = new Date().getFullYear();
  // The store pages, once the apps are published (Admin → Connections → Phone apps). Hidden inside the apps themselves.
  const env = envNow();
  const stores = [env.APP_PLAY_URL && { href: env.APP_PLAY_URL, small: "Get it on", big: "Google Play" }, env.APP_STORE_URL && { href: env.APP_STORE_URL, small: "Download on the", big: "App Store" }].filter(Boolean) as { href: string; small: string; big: string }[];
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="foot-grid">
          <div className="foot-brand">
            <strong><Logo height={36} tone="light" /></strong>
            <p>Find property from verified companies and agents, check before you pay, and manage property portfolios in one place.</p>
            <InstallButton />
            {stores.length ? (
              <div className="get-app" aria-label="Get the Housy app">
                {stores.map((st) => (
                  <a key={st.big} className="store-btn" href={st.href} target="_blank" rel="noopener noreferrer">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M10.5 18.5h3" /></svg>
                    <span><small>{st.small}</small><b>{st.big}</b></span>
                  </a>
                ))}
              </div>
            ) : null}
          </div>
          {COLS.map((c) => (
            <nav key={c.title} aria-label={c.title}>
              <h3>{c.title}</h3>
              <ul>{c.links.map(([href, label]) => <li key={label}><Link href={href}>{label}</Link></li>)}</ul>
            </nav>
          ))}
        </div>
        <div className="foot-bottom">
          <span>© {year} {PLATFORM_NAME}. Prices are in Nigerian naira unless stated.</span>
          <span className="footer-credit">Flags by <a href="https://github.com/twitter/twemoji" rel="noopener noreferrer" target="_blank">Twemoji</a> (CC BY 4.0).</span>
          <span>Verification badges describe checks on identity and business records. They are not a guarantee about any property.</span>
        </div>
      </div>
    </footer>
  );
}
