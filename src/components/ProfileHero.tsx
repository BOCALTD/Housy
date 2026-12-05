/* eslint-disable @next/next/no-img-element */

const initials = (s: string) => s.replace(/\[[^\]]*\]/g, " ").split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "•";

/**
 * The top of a public profile (agent, company, flatmate): a cover, the profile photo or logo in a gold ring, the name, and
 * whatever the page adds under it. Without a photo the ring shows the initials.
 */
export function ProfileHero({ name, photo, cover, logo = false, eyebrow, title, children }: {
  name: string; photo: string | null; cover?: string | null; logo?: boolean; eyebrow?: React.ReactNode; title?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <section className="pub-hero">
      <div className="profile-cover" style={cover ? { backgroundImage: `url(${cover})` } : undefined} />
      <div className="pub-row">
        <span className="gold-ring"><span className={`ring-in${photo && logo ? " logo" : ""}`}>{photo ? <img src={photo} alt={logo ? `${name} logo` : `${name}'s photo`} /> : <span aria-hidden="true">{initials(name)}</span>}</span></span>
        <div className="pub-id">
          {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
          <h1>{title ?? name}</h1>
        </div>
      </div>
      <div className="pub-body stack">{children}</div>
    </section>
  );
}
