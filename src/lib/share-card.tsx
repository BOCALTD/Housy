import { ImageResponse } from "next/og";
import sharp from "sharp";
import { BRAND } from "@/lib/brand";
import { withPublic } from "@/lib/db";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Inter (SIL Open Font Licence, src/assets/fonts) is bundled so the naira sign and every letter draw without downloading a font. */
let fonts: { name: string; data: Buffer; weight: 500 | 700; style: "normal" }[] | null = null;
function cardFonts() {
  if (fonts) return fonts;
  try {
    const dir = join(process.cwd(), "src/assets/fonts");
    fonts = [{ name: "Inter", data: readFileSync(join(dir, "Inter-Medium.otf")), weight: 500, style: "normal" }, { name: "Inter", data: readFileSync(join(dir, "Inter-Bold.otf")), weight: 700, style: "normal" }];
  } catch { fonts = []; }
  return fonts;
}

/**
 * The picture a link preview shows (WhatsApp, Facebook, X, LinkedIn, Telegram): the property's photo beside its price and
 * place, or a profile card, always with the platform's name so people can find their way back. 1200 x 630, the size every
 * network accepts.
 */
export const CARD_SIZE = { width: 1200, height: 630 };

/** The first photo of a published listing that the card renderer can draw (PNG or JPEG), as a data URL. */
export async function cardPhoto(listingId: string): Promise<string | null> {
  const p = await withPublic((tx) => tx.listingPhoto.findFirst({
    where: { listingId, kind: "PHOTO", mimeType: { in: ["image/jpeg", "image/png"] } }, orderBy: { position: "asc" }, select: { mimeType: true, bytes: true },
  })).catch(() => null);
  if (!p || p.bytes.length > 4_000_000) return null;
  return `data:${p.mimeType};base64,${Buffer.from(p.bytes).toString("base64")}`;
}

const AMBER = BRAND.amber, INK = BRAND.ink, MUTED = BRAND.grey;

function BrandLockup({ height, color = "#FFFFFF" }: { height: number; color?: string }) {
  const l = BRAND.lockup, m = BRAND.mark;
  return (
    <svg width={Math.round((height * l.width) / l.height)} height={height} viewBox={`0 0 ${l.width} ${l.height}`}>
      <path d={m.path} fill="none" stroke={color} strokeWidth={m.stroke} strokeLinejoin="miter" strokeMiterlimit={10} />
      <rect x={m.door.x} y={m.door.y} width={m.door.w} height={m.door.h} fill={BRAND.door} />
      <path transform={l.wordmarkTransform} fill={color} d={BRAND.wordmark} />
    </svg>
  );
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

type CardInput = { photo?: string | null; face?: string | null; faceFit?: "cover" | "contain"; initials?: string; eyebrow: string; title: string; big?: string; lines: string[]; cta: string };

/**
 * The card as a JPEG of about 100 to 200 KB. A PNG of a photo is 700 KB or more, and WhatsApp shows no picture for a preview
 * image over roughly 300 KB, so the photo would be missing exactly where most links are shared.
 */
export async function shareCard(o: CardInput): Promise<Response> {
  const png = Buffer.from(await renderCard(o).arrayBuffer());
  let out: Buffer = png, type = "image/png";
  try {
    for (const quality of [82, 72, 62]) {
      out = await sharp(png).flatten({ background: INK }).jpeg({ quality, mozjpeg: true }).toBuffer(); type = "image/jpeg";
      if (out.length < 280_000) break;
    }
  } catch { out = png; type = "image/png"; }
  return new Response(new Uint8Array(out), { headers: { "Content-Type": type, "Cache-Control": "public, max-age=3600, s-maxage=3600" } });
}

/** A profile photo or logo for the card's round frame, as a data URL the renderer can draw (it cannot draw WebP). */
export function cardFace(img: { bytes: Uint8Array | Buffer; type: string } | null | undefined): string | null {
  if (!img || !/^image\/(jpeg|png)$/.test(img.type) || img.bytes.length > 3_000_000) return null;
  return `data:${img.type};base64,${Buffer.from(img.bytes).toString("base64")}`;
}

function renderCard(o: CardInput) {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: INK, color: "#FFFFFF", fontFamily: "Inter" }}>
        {o.photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={o.photo} width={600} height={630} style={{ width: 600, height: 630, objectFit: "cover" }} alt="" />
        ) : (
          <div style={{ width: 420, height: 630, display: "flex", alignItems: "center", justifyContent: "center", background: "#2A2D33" }}>
            {o.face ? (
              <div style={{ width: 268, height: 268, borderRadius: 134, background: AMBER, display: "flex", alignItems: "center", justifyContent: "center" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={o.face} width={248} height={248} alt="" style={{ width: 248, height: 248, borderRadius: 124, objectFit: o.faceFit ?? "cover", background: "#FFFFFF", border: "6px solid #2A2D33" }} />
              </div>
            ) : (
              <div style={{ width: 240, height: 240, borderRadius: 120, background: AMBER, color: INK, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 96, fontWeight: 700 }}>
                {o.initials || "H"}
              </div>
            )}
          </div>
        )}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "56px 56px 48px" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 24, letterSpacing: 4, textTransform: "uppercase", color: AMBER }}>{clip(o.eyebrow, 40)}</div>
            <div style={{ marginTop: 18, fontSize: o.title.length > 48 ? 44 : 54, fontWeight: 700, lineHeight: 1.1 }}>{clip(o.title, 80)}</div>
            {o.big ? <div style={{ marginTop: 22, fontSize: 48, fontWeight: 700, color: AMBER }}>{clip(o.big, 32)}</div> : null}
            {o.lines.filter(Boolean).slice(0, 3).map((l) => <div key={l} style={{ marginTop: 12, fontSize: 28, color: MUTED }}>{clip(l, 52)}</div>)}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center" }}>
              <BrandLockup height={46} />
            </div>
            <div style={{ fontSize: 24, background: AMBER, color: INK, padding: "10px 20px", borderRadius: 10, fontWeight: 700 }}>{o.cta}</div>
          </div>
        </div>
      </div>
    ),
    { ...CARD_SIZE, fonts: cardFonts() },
  );
}

export const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
