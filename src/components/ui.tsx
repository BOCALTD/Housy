import Link from "next/link";
import { cloneElement, isValidElement } from "react";
import { Fold } from "./Fold";
import { humanize, tone } from "@/lib/labels";

export function Pill({ status, label }: { status: string; label?: string }) {
  return <span className={`pill ${tone(status)}`}>{label ?? humanize(status)}</span>;
}

/** Shows ?error= and ?notice= messages set by server actions. */
/**
 * Messages from a form (?error=, ?notice=, ?warning=) appear as toasts, shown by UrlToasts in the root layout on every page.
 * This keeps a plain copy for anyone browsing without JavaScript.
 */
export function Flash({ searchParams }: { searchParams?: { error?: string; notice?: string; warning?: string } }) {
  const m = searchParams?.error ? ["error", searchParams.error] : searchParams?.warning ? ["warning", searchParams.warning] : searchParams?.notice ? ["notice", searchParams.notice] : null;
  return m ? <noscript><div className={`flash ${m[0]}`}>{m[1]}</div></noscript> : null;
}

/** The cover picture of a property, or the house outline when it has none. */
export function PropPhoto({ id }: { id?: string | null }) {
  // eslint-disable-next-line @next/next/no-img-element
  return id ? <img className="prop-photo" src={`/photos/${id}`} alt="" loading="lazy" decoding="async" /> : <HouseIcon />;
}

export function HouseIcon() {
  return (
    <svg viewBox="0 0 120 80" fill="none" strokeWidth="2.5" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 40 60 8l50 32M20 36v36h80V36M48 72V48h24v24" />
    </svg>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="field">
      {label}
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function EnumOptions({ values }: { values: readonly string[] }) {
  return <>{values.map((v) => <option key={v} value={v}>{humanize(v)}</option>)}</>;
}

export type SP = { [key: string]: string | string[] | undefined };

export function sp(searchParams: SP | undefined, key: string): string | undefined {
  const v = searchParams?.[key];
  return Array.isArray(v) ? v[0] : v;
}

/** Marks rows past the limit hidden on the server, so a folded list arrives short (Fold shows more on request). */
function foldRows(rows: React.ReactNode[], limit: number) {
  return rows.map((r, i) => (i >= limit && isValidElement(r) ? cloneElement(r as React.ReactElement<Record<string, unknown>>, { "data-fold-hidden": "" }) : r));
}

/** Show the first few items; the control under the list shows more, then "Show less", so long lists never stretch the page. */
export function ShowMore({ items, limit = 5, noun = "more" }: { items: React.ReactNode[]; limit?: number; noun?: string }) {
  return <Fold total={items.length} limit={limit} noun={noun}><ul className="timeline">{foldRows(items, limit)}</ul></Fold>;
}

/** Cards in a column: the first few show, the rest fold behind "Show more". Each item should be an <li> styled as a card. */
export function CardMore({ items, limit = 6, noun = "more" }: { items: React.ReactNode[]; limit?: number; noun?: string }) {
  return <Fold total={items.length} limit={limit} noun={noun}><ul className="card-list">{foldRows(items, limit)}</ul></Fold>;
}

/** A table that shows the first rows and folds the rest behind "Show more", in one table with one set of column headings. */
export function TableMore({ head, rows, limit = 10, noun = "more rows", stacked = false }: { head: React.ReactNode; rows: React.ReactNode[]; limit?: number; noun?: string; stacked?: boolean }) {
  // stacked: on phones each row becomes a small card, with every cell labelled from its data-label.
  const cls = stacked ? "stack-table" : undefined;
  return (
    <Fold total={rows.length} limit={limit} noun={noun}>
      <div className="table-wrap"><table className={cls}><thead>{head}</thead><tbody>{foldRows(rows, limit)}</tbody></table></div>
    </Fold>
  );
}

/** Previous and Next for a long list, with where you are. `href` builds the link for a page number (0 is the first). */
export function Pager({ page, total, pageSize, href, noun = "items" }: { page: number; total: number; pageSize: number; href: (page: number) => string; noun?: string }) {
  const last = Math.max(0, Math.ceil(total / pageSize) - 1);
  if (total <= pageSize) return null;
  const from = page * pageSize + 1, to = Math.min(total, (page + 1) * pageSize);
  return (
    <nav className="row between" aria-label="Pages" style={{ padding: "8px 4px" }}>
      {page > 0 ? <Link className="btn" href={href(page - 1)} rel="prev">Previous</Link> : <span />}
      <span className="small muted">{from}–{to} of {total} {noun}</span>
      {page < last ? <Link className="btn" href={href(page + 1)} rel="next">Next</Link> : <span />}
    </nav>
  );
}
