import Link from "next/link";
import { requirePlatformAdmin } from "@/lib/auth";
import { listErrors } from "@/lib/services/error-reports";
import { formatDate } from "@/lib/dates";
import { Flash, Pager, sp, type SP } from "@/components/ui";
import { errorFixedAction } from "./actions";

export const metadata = { title: "Crash reports" };
export const dynamic = "force-dynamic";

const when = (d: Date) => `${formatDate(d)} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })}`;

export default async function AdminErrorsPage({ searchParams: searchP }: { searchParams?: Promise<SP> }) {
  const searchParams = await searchP;
  const admin = await requirePlatformAdmin();
  const status = sp(searchParams, "status") === "fixed" ? "fixed" : "open";
  const source = sp(searchParams, "source") === "SERVER" ? "SERVER" : sp(searchParams, "source") === "BROWSER" ? "BROWSER" : "";
  const page = Math.max(0, Number(sp(searchParams, "page") ?? 0) || 0);
  const list = await listErrors(admin.id, { status, source, page });
  const href = (p: number, s = status, src: string = source) => `/admin/errors?status=${s}${src ? `&source=${src}` : ""}${p ? `&page=${p}` : ""}`;
  const back = href(page);
  return (
    <div className="stack-lg">
      <div className="stack" style={{ gap: 6 }}>
        <p className="eyebrow">Platform Super Super Admin</p>
        <h1>Crash reports</h1>
        <p className="muted">Pages that broke for someone, and server errors, grouped so the same problem shows once with how often it happened. Nothing here is shown to members. <Link href="/admin">Back to platform administration</Link></p>
      </div>
      <Flash searchParams={{ error: sp(searchParams, "error"), notice: sp(searchParams, "notice") }} />
      <section className="card stack">
        <div className="stats">
          <div className="stat"><b>{list.open}</b><span>Open</span></div>
          <div className="stat"><b>{list.today}</b><span>Seen in the last day</span></div>
        </div>
        <nav className="row" aria-label="Filter crash reports">
          <Link className={`btn small${status === "open" && !source ? " primary" : ""}`} href={href(0, "open", "")}>Open</Link>
          <Link className={`btn small${source === "BROWSER" ? " primary" : ""}`} href={href(0, status, "BROWSER")}>In the browser</Link>
          <Link className={`btn small${source === "SERVER" ? " primary" : ""}`} href={href(0, status, "SERVER")}>On the server</Link>
          <Link className={`btn small${status === "fixed" ? " primary" : ""}`} href={href(0, "fixed", "")}>Marked fixed</Link>
        </nav>
      </section>
      <section className="card stack">
        <h2>{status === "fixed" ? "Marked fixed" : "Open"} ({list.total})</h2>
        {list.rows.length === 0 ? (
          <p className="muted">{status === "fixed" ? "Nothing marked fixed yet." : "No crashes reported. When a page breaks for someone, it appears here."}</p>
        ) : (
          <ul className="timeline crash-list">
            {list.rows.map((r) => (
              <li key={r.id} className="crash-item stack" style={{ gap: 6 }}>
                <div className="row between" style={{ alignItems: "flex-start" }}>
                  <strong className="crash-msg">{r.message}</strong>
                  <span className={`pill ${r.count >= 10 ? "bad" : r.count >= 3 ? "warn" : ""}`}>{r.count} {r.count === 1 ? "time" : "times"}</span>
                </div>
                <p className="small muted">
                  {r.source === "SERVER" ? "Server" : "Browser"}
                  {r.path ? <> · page <code>{r.path}</code></> : null}
                  {r.device || r.browser ? <> · last on {[r.device, r.browser].filter(Boolean).join(", ")}</> : null}
                  {r.people ? <> · {r.people} signed-in {r.people === 1 ? "person" : "people"}</> : null}
                </p>
                <p className="small muted">First seen {when(r.firstSeenAt)} · last seen {when(r.lastSeenAt)}{r.digest ? <> · reference <code>{r.digest}</code></> : null}</p>
                {r.stack ? <details className="inline"><summary>Technical details</summary><pre className="crash-stack">{r.stack}</pre></details> : null}
                <form action={errorFixedAction} className="row">
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="back" value={back} />
                  <input type="hidden" name="fixed" value={r.resolvedAt ? "0" : "1"} />
                  <button type="submit" className="btn small">{r.resolvedAt ? "Open again" : "Mark fixed"}</button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <Pager page={list.page} total={list.total} pageSize={list.take} href={(p) => href(p)} noun="reports" />
      </section>
    </div>
  );
}
