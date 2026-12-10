import { BRAND } from "./brand";
import { PLATFORM_NAME } from "./labels";
// Reusable email templates. Each template turns a small set of values into a subject, plain text and HTML. Values are always
// escaped, subjects cannot carry line breaks, and links must be web addresses or paths on this site.

export interface Rendered { subject: string; text: string; html: string }
export interface Layout { baseUrl: string; platform: string; recipientName: string; unsubscribeUrl: string | null; settingsUrl: string }
type V = Record<string, unknown>;
interface Body {
  subject: string; heading: string; lines: string[]; cta?: { label: string; path: string };
  /** A short label above the heading ("New match", "Security"). */
  eyebrow?: string;
  /** "alert" draws the label in red, for security messages. */
  tone?: "alert";
  /** Key facts shown as a small table (Price, Location, When). */
  facts?: [string, string][];
  /** Someone's own words, shown as a quote. */
  quote?: string;
  /** A small line under the button. */
  note?: string;
}

const s = (v: unknown, max = 300) => (typeof v === "string" ? v : v == null ? "" : String(v)).replace(/[\r\n\t]+/g, " ").trim().slice(0, max);
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (kobo: unknown) => { const n = Number(kobo); return Number.isFinite(n) && n > 0 ? `₦${Math.round(n / 100).toLocaleString("en-NG")}` : ""; };

/** Only http(s) links, or a path that starts with a single slash, are ever put into an email. */
export function safeLink(base: string, link: string): string | null {
  const l = link.trim();
  if (!l) return null;
  if (/^https?:\/\//i.test(l)) return l;
  return l.startsWith("/") && !l.startsWith("//") ? `${base.replace(/\/+$/, "")}${l}` : null;
}

const factsFrom = (v: unknown): [string, string][] =>
  (Array.isArray(v) ? v : []).slice(0, 8).map((f) => [s((f as V)?.label, 40), s((f as V)?.value, 160)] as [string, string]).filter(([l, x]) => l && x);

export const TEMPLATES: Record<string, (v: V) => Body> = {
  generic: (v) => ({ subject: s(v.title, 160) || "A notice from us", heading: s(v.title, 160), lines: [s(v.body, 600)].filter(Boolean), facts: factsFrom(v.facts), cta: v.link ? { label: s(v.cta) || "Open", path: s(v.link, 300) } : undefined }),
  welcome: (v) => {
    const k = s(v.kind);
    const line = k === "company" ? "Your company workspace is ready. Add your team, your properties and your first listing when you are ready."
      : k === "agent" ? "Your agent workspace is ready. Finish your profile and verification so clients can find and trust you, then add your first listing."
      : "Your account is ready. Browse homes, follow agents you like and save a search to be told about new matches.";
    const steps: [string, string][] = k === "company" ? [["First", "Add your team"], ["Then", "Add your properties"], ["After that", "Publish your first listing"]]
      : k === "agent" ? [["First", "Finish your profile"], ["Then", "Get verified"], ["After that", "Add your first listing"]]
      : [["First", "Save a search"], ["Then", "Follow agents you like"], ["After that", "Book an inspection"]];
    return {
      subject: `Welcome to ${PLATFORM_NAME}, ${s(v.name, 60) || "there"}`, eyebrow: "Welcome", heading: `You are in, ${s(v.name, 60).split(" ")[0] || "welcome"}`,
      lines: [line], facts: steps, note: "You decide which emails you get from your notification settings.",
      cta: { label: k === "company" || k === "agent" ? "Open your workspace" : "Find a home", path: k === "company" || k === "agent" ? "/app" : "/" },
    };
  },
  enquiry_received: (v) => ({ subject: `New enquiry about ${s(v.listing, 120)}`, eyebrow: "New enquiry", heading: `${s(v.from, 80) || "Someone"} asked about a property`, lines: [s(v.listing, 120)].filter(Boolean), quote: s(v.message, 400) || undefined, note: "Quick replies win clients: most people choose the first agent who answers.", cta: { label: "Reply now", path: "/app/crm" } }),
  property_alert: (v) => ({
    subject: `New match: ${s(v.title, 120)}`, eyebrow: "New match", heading: s(v.title, 160) || "A new property matches what you asked for",
    lines: ["A new property matches the search you saved."],
    facts: ([["Location", s(v.city)], ["Price", money(v.priceKobo)], ["Bedrooms", v.bedrooms != null ? s(v.bedrooms) : ""], ["Why you are seeing this", s(v.reason)]] as [string, string][]).filter(([, x]) => x),
    cta: { label: "View the property", path: s(v.link, 300) || "/" },
  }),
  availability_alert: (v) => ({ subject: `${s(v.title, 120)}: ${s(v.change, 60) || "update"}`, eyebrow: "Watched property", heading: "A property you are watching has changed", lines: [s(v.title, 160)].filter(Boolean), facts: s(v.change, 200) ? [["What changed", s(v.change, 200)]] : [], cta: { label: "View the property", path: s(v.link, 300) || "/" } }),
  new_agent: (v) => ({ subject: `New in ${s(v.city, 60) || "your area"}: ${s(v.name, 80)}`, eyebrow: "Near you", heading: "A new agent or company near you", lines: [`${s(v.name, 80)} has joined the directory${v.city ? ` in ${s(v.city, 60)}` : ""}.`], cta: { label: "See the profile", path: s(v.link, 300) || "/directory" } }),
  rent_reminder: (v) => ({ subject: `Rent reminder: ${s(v.property, 120)}`, eyebrow: "Reminder", heading: "Rent is due soon", lines: [`Rent for ${s(v.property, 120)} is due soon.`], facts: ([["Property", s(v.property, 120)], ["Due", s(v.due, 40)], ["Amount", money(v.amountKobo)]] as [string, string][]).filter(([, x]) => x), cta: v.link ? { label: "View details", path: s(v.link, 300) } : undefined }),
  inspection_scheduled: (v) => ({ subject: `Inspection scheduled: ${s(v.property, 120)}`, eyebrow: "Inspection", heading: "An inspection is scheduled", lines: [`${s(v.property, 120)} is due for inspection.`], facts: s(v.when, 40) ? [["When", s(v.when, 40)]] : [], cta: v.link ? { label: "View the inspection", path: s(v.link, 300) } : undefined }),
  review_request: (v) => ({ subject: `How was your experience with ${s(v.agent, 80)}?`, eyebrow: "Your opinion", heading: `How was ${s(v.agent, 80) || "your agent"}?`, lines: [`You can review ${s(v.agent, 80)} about ${s(v.about, 120)}. It takes a minute and helps others choose well.`], note: "The link works once.", cta: { label: "Write a review", path: s(v.link, 300) } }),
  security_notice: (v) => ({ subject: s(v.title, 160) || "Security notice for your account", eyebrow: "Security", tone: "alert", heading: s(v.title, 160) || "Security notice", lines: [s(v.body, 600)].filter(Boolean), facts: factsFrom(v.facts), note: "If this was not you, change your password now and contact support.", cta: { label: s(v.cta, 40) || "Review your account security", path: s(v.link, 300) || "/me/security" } }),
  password_reset: (v) => ({ subject: "Choose a new password", eyebrow: "Security", tone: "alert", heading: "Reset your password", lines: ["Someone, hopefully you, asked to reset the password for your account. Use the button below to choose a new one."], note: "The link works once and expires in 1 hour. If you did not ask for this, ignore this email: your password stays the same.", cta: v.link ? { label: "Choose a new password", path: s(v.link, 300) } : undefined }),
  digest: (v) => {
    const items = Array.isArray(v.items) ? (v.items as V[]).slice(0, 25) : [];
    return { subject: `${items.length} update${items.length === 1 ? "" : "s"} for you`, eyebrow: "Your updates", heading: `${items.length} thing${items.length === 1 ? "" : "s"} happened while you were away`, lines: items.map((i) => [s(i.title, 160), s(i.body, 160)].filter(Boolean).join(": ")), cta: { label: "Open all notifications", path: "/me/notifications" } };
  },
};

/** Housy's email colours: ink band, warm paper background, white card, amber button. */
const C = { ink: BRAND.ink, paper: "#F4F1EA", card: "#FFFFFF", text: "#1F2933", muted: "#5B6573", soft: "#FFF6E2", line: "#ECE7DD", amber: BRAND.amber, alert: "#B42318" };

export function renderEmail(template: string, vars: V, layout: Layout): Rendered {
  const t = TEMPLATES[template] ?? TEMPLATES.generic;
  const b = t(vars);
  const cta = b.cta ? { label: b.cta.label, url: safeLink(layout.baseUrl, b.cta.path) } : null;
  const items = template === "digest" && Array.isArray(vars.items) ? (vars.items as V[]).slice(0, 25) : null;
  const facts = (b.facts ?? []).filter(([l, x]) => l && x);
  const foot = layout.unsubscribeUrl
    ? `You are getting this because of your notification settings. Change them: ${layout.settingsUrl} . Stop emails like this: ${layout.unsubscribeUrl}`
    : `This is a service message about your account, so it cannot be switched off. Your other email choices: ${layout.settingsUrl}`;
  const text = [
    `Hello ${layout.recipientName},`, "", b.heading, "", ...b.lines,
    ...(b.quote ? ["", `"${b.quote}"`] : []),
    ...(facts.length ? ["", ...facts.map(([l, x]) => `${l}: ${x}`)] : []),
    ...(cta?.url ? ["", `${cta.label}: ${cta.url}`] : []),
    ...(b.note ? ["", b.note] : []),
    "", "--", layout.platform, foot,
  ].join("\n");

  const home = layout.baseUrl.replace(/\/+$/, "");
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const preheader = esc((b.lines[0] ?? b.heading).slice(0, 140));
  const body = items
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 8px">${items.map((i) => {
        const u = safeLink(layout.baseUrl, s(i.link, 300));
        const title = esc(s(i.title, 160)), sub = esc(s(i.body, 160));
        const inner = `<strong style="color:${C.text};font-size:15px">${title}</strong>${sub ? `<br><span style="color:${C.muted};font-size:14px">${sub}</span>` : ""}`;
        return `<tr><td class="hx-row" style="padding:12px 14px;background:${C.soft};border-radius:12px">${u ? `<a href="${esc(u)}" style="text-decoration:none">${inner}</a>` : inner}</td></tr><tr><td style="height:8px;line-height:8px;font-size:0">&nbsp;</td></tr>`;
      }).join("")}</table>`
    : b.lines.map((l) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.6;color:${C.text}" class="hx-text">${esc(l)}</p>`).join("");
  const quote = b.quote ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 18px"><tr><td class="hx-row" style="padding:14px 16px;background:${C.soft};border-radius:12px;font-size:15px;line-height:1.6;color:${C.text};font-style:italic">&ldquo;${esc(b.quote)}&rdquo;</td></tr></table>` : "";
  const factTable = facts.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="hx-row" style="margin:4px 0 20px;background:${C.soft};border-radius:12px">${facts.map(([l, x], n) => `<tr><td style="padding:${n ? 4 : 14}px 16px ${n === facts.length - 1 ? 14 : 4}px;font-size:13px;color:${C.muted};width:38%;vertical-align:top" class="hx-muted">${esc(l)}</td><td style="padding:${n ? 4 : 14}px 16px ${n === facts.length - 1 ? 14 : 4}px 0;font-size:15px;color:${C.text};font-weight:600;vertical-align:top" class="hx-text">${esc(x)}</td></tr>`).join("")}</table>` : "";
  const button = cta?.url ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 6px"><tr><td style="border-radius:999px;background:${C.amber};box-shadow:0 6px 16px rgba(251,176,23,.35)"><a href="${esc(cta.url)}" style="display:inline-block;padding:14px 26px;font-family:${font};font-size:16px;font-weight:700;color:${C.ink};text-decoration:none;border-radius:999px">${esc(cta.label)}</a></td></tr></table><p style="margin:10px 0 0;font-size:12px;line-height:1.5;color:${C.muted}" class="hx-muted">Button not working? Copy this address into your browser:<br><a href="${esc(cta.url)}" style="color:${C.muted};word-break:break-all">${esc(cta.url)}</a></p>` : "";
  const note = b.note ? `<p style="margin:18px 0 0;font-size:13px;line-height:1.55;color:${C.muted}" class="hx-muted">${esc(b.note)}</p>` : "";
  const eyebrow = b.eyebrow ? `<p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${b.tone === "alert" ? C.alert : "#A8730A"}" class="${b.tone === "alert" ? "hx-alert" : "hx-eyebrow"}">${esc(b.eyebrow)}</p>` : "";
  const footLinks = layout.unsubscribeUrl
    ? `You are getting this because of your <a href="${esc(layout.settingsUrl)}" style="color:${C.muted}">notification settings</a>. <a href="${esc(layout.unsubscribeUrl)}" style="color:${C.muted}">Stop emails like this</a>.`
    : `This is a service message about your account, so it cannot be switched off. <a href="${esc(layout.settingsUrl)}" style="color:${C.muted}">Your other email choices</a>.`;

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(b.subject)}</title>
<style>
@media (max-width:620px){.hx-card,.hx-head{border-radius:0!important}.hx-pad{padding:24px 20px!important}.hx-h1{font-size:22px!important}.hx-foot{padding:20px!important}}
@media (prefers-color-scheme:dark){.hx-bg{background:#121316!important}.hx-card{background:#1C1E22!important}.hx-text,.hx-h1{color:#F2F2F0!important}.hx-muted{color:#A9AFB8!important}.hx-row{background:#26282D!important}.hx-eyebrow{color:#F0B85A!important}.hx-alert{color:#FF8A80!important}.hx-head{background:#0B0C0E!important}}
</style></head>
<body style="margin:0;padding:0;background:${C.paper};font-family:${font}" class="hx-bg">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.paper}" class="hx-bg"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td class="hx-head" style="background:${C.ink};border-radius:20px 20px 0 0;padding:22px 32px">
<a href="${esc(home)}/" style="text-decoration:none"><img src="${esc(home)}/brand/housy-logo-email-white.png" width="114" height="32" alt="${esc(layout.platform)}" style="display:block;border:0;height:32px;width:auto;color:#FFFFFF;font-size:20px;font-weight:700"></a>
</td></tr>
<tr><td class="hx-card hx-pad" style="background:${C.card};border-radius:0 0 20px 20px;padding:32px;box-shadow:0 12px 32px rgba(31,33,37,.08)">
<p style="margin:0 0 18px;font-size:15px;color:${C.muted}" class="hx-muted">Hello ${esc(layout.recipientName)},</p>
${eyebrow}<h1 class="hx-h1" style="margin:0 0 16px;font-size:26px;line-height:1.25;color:${C.text};font-weight:800">${esc(b.heading)}</h1>
${body}${quote}${factTable}${button}${note}
</td></tr>
<tr><td class="hx-muted hx-foot" style="padding:22px 32px;text-align:left;font-size:12px;line-height:1.6;color:${C.muted}">
<strong style="color:${C.text}" class="hx-text">${esc(layout.platform)}</strong> &middot; ${esc(BRAND.tagline)}<br>${footLinks}<br>
Housy never asks for your password or a payment by email. Pay only after you have inspected the property.
</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: b.subject.replace(/[\r\n]+/g, " ").slice(0, 200), text, html };
}
