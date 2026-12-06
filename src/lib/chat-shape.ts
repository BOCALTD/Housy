/** How long after sending a written message can still be edited: long enough to fix a slip, short enough that agreed terms stay put. */
export const EDIT_MINUTES = 15;
/** Whether a message sent at `sentAt` can still be edited at `now`. */
export const stillEditable = (sentAt: Date | string, now = Date.now()) => now - new Date(sentAt).getTime() <= EDIT_MINUTES * 60_000;

/** A message as the chat screen receives it (plain values only, so it can cross from the server to the browser). */
export type ChatFile = { id: string; name: string; mime: string; size: number; durationMs: number | null };
export type ChatReaction = { emoji: string; userId: string };
export type ChatMsg = { id: string; senderId: string; senderName: string; kind: string; body: string; details: Record<string, unknown>; masked: boolean; at: string; file?: ChatFile | null; reactions?: ChatReaction[]; editedAt?: string | null };

type Att = { id: string; name: string; mimeType: string; sizeBytes: number; durationMs: number | null } | null | undefined;
export function chatMessage(m: { id: string; senderId: string; senderName: string; kind: string; body: string; details: unknown; masked: boolean; createdAt: Date; attachment?: Att; reactions?: ChatReaction[]; edits?: { body: string; masked: boolean; createdAt: Date }[] }): ChatMsg {
  const e = m.edits?.[0];
  const a = m.attachment;
  return {
    id: m.id, senderId: m.senderId, senderName: m.senderName, kind: m.kind, body: e?.body ?? m.body, details: (m.details ?? {}) as Record<string, unknown>, masked: e?.masked ?? m.masked, at: m.createdAt.toISOString(),
    file: a ? { id: a.id, name: a.name, mime: a.mimeType, size: a.sizeBytes, durationMs: a.durationMs } : null, reactions: m.reactions ?? [], editedAt: e ? e.createdAt.toISOString() : null,
  };
}

/** "Today", "Yesterday", a weekday this week, or a date: the separators between days in a chat (in the reader's time zone). */
export function dayLabel(iso: string, now = new Date(), tz = "Africa/Lagos"): string {
  const key = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: tz });
  const d = new Date(iso);
  const today = key(now), yest = key(new Date(now.getTime() - 864e5));
  if (key(d) === today) return "Today";
  if (key(d) === yest) return "Yesterday";
  if (now.getTime() - d.getTime() < 6 * 864e5) return d.toLocaleDateString("en-NG", { weekday: "long", timeZone: tz });
  return d.toLocaleDateString("en-NG", { day: "numeric", month: "long", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric", timeZone: tz });
}

/** "14:05" in the reader's time zone. */
export function timeLabel(iso: string, tz = "Africa/Lagos"): string {
  return new Date(iso).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
}
