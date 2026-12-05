import { ensureReputation, publicCompany } from "@/lib/services/reviews";
import { CARD_SIZE, cardFace, initialsOf, shareCard } from "@/lib/share-card";
import { publicLogo } from "@/lib/services/company-logo";

// The link-preview picture for a shared company profile: name and rating.
export const size = CARD_SIZE;
export const contentType = "image/jpeg";
export const alt = "A property company's profile";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const c = /^[0-9a-f-]{36}$/.test(id) ? await publicCompany(id).catch(() => null) : null;
  if (!c) return shareCard({ eyebrow: "Company", title: "Find verified property companies", lines: [], cta: "See companies" });
  const [rep, logo] = await Promise.all([ensureReputation("COMPANY", c.companyId).catch(() => null), publicLogo(c.companyId).catch(() => null)]);
  return shareCard({
    face: logo?.logoBytes && logo.logoMime && !logo.suspendedAt ? cardFace({ bytes: logo.logoBytes, type: logo.logoMime }) : null,
    faceFit: "contain",
    initials: initialsOf(c.displayName),
    eyebrow: c.kind === "DEVELOPER" ? "Property developer" : "Property company",
    title: c.displayName,
    big: rep && rep.reviewCount > 0 ? `${rep.average.toFixed(1)} out of 5 · ${rep.reviewCount} review${rep.reviewCount === 1 ? "" : "s"}` : undefined,
    lines: [c.tagline],
    cta: "See properties",
  });
}
