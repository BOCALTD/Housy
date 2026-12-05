import { ensureReputation, publicAgent } from "@/lib/services/reviews";
import { CARD_SIZE, cardFace, initialsOf, shareCard } from "@/lib/share-card";
import { profileImage } from "@/lib/services/profile";

// The link-preview picture for a shared agent profile: name, company and rating.
export const size = CARD_SIZE;
export const contentType = "image/jpeg";
export const alt = "An estate agent's profile";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const a = /^[0-9a-f-]{36}$/.test(id) ? await publicAgent(id).catch(() => null) : null;
  if (!a) return shareCard({ eyebrow: "Agent", title: "Find trusted agents", lines: [], cta: "See agents" });
  const [rep, face] = await Promise.all([ensureReputation("AGENT", a.userId).catch(() => null), profileImage(a.userId, "avatar").catch(() => null)]);
  return shareCard({
    face: cardFace(face),
    initials: initialsOf(a.displayName),
    eyebrow: a.companyName ? `Agent · ${a.companyName}` : "Agent",
    title: a.displayName,
    big: rep && rep.reviewCount > 0 ? `${rep.average.toFixed(1)} out of 5 · ${rep.reviewCount} review${rep.reviewCount === 1 ? "" : "s"}` : undefined,
    lines: [a.headline],
    cta: "See profile",
  });
}
