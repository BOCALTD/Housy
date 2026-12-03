import { bushaWebhook } from "@/lib/services/crypto-payments";

export const dynamic = "force-dynamic";

/**
 * Busha (the conversion partner for crypto paid in local currency) reports each step of a transfer (received, converted, paid
 * to the seller's bank, failed, refunded) and each seller's identity-check result. The body is read exactly as sent: only
 * messages with a valid x-bu-signature (HMAC-SHA256 of the body with the webhook secret) are accepted, and a repeated message
 * changes nothing.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 200_000) return new Response("Too large", { status: 413 });
  const ok = await bushaWebhook(raw, req.headers.get("x-bu-signature"));
  return ok ? Response.json({ received: true }) : new Response("Invalid signature", { status: 401 });
}
