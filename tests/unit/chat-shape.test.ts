import { test } from "node:test";
import assert from "node:assert/strict";
import { dayLabel, timeLabel } from "../../src/lib/chat-shape";

test("chat day separators and times read like a phone chat (Lagos time)", () => {
  const now = new Date("2026-11-05T12:00:00Z");
  assert.equal(dayLabel("2026-11-05T06:00:00Z", now), "Today");
  assert.equal(dayLabel("2026-11-04T20:00:00Z", now), "Yesterday");
  assert.equal(dayLabel("2026-11-02T10:00:00Z", now), "Monday");
  assert.match(dayLabel("2026-09-15T10:00:00Z", now), /15 September/);
  assert.match(dayLabel("2025-09-15T10:00:00Z", now), /2025/);
  assert.equal(timeLabel("2026-11-05T13:05:00Z"), "14:05");
});

test("a written message can be edited for 15 minutes after sending, then not", async () => {
  const { stillEditable, EDIT_MINUTES } = await import("../../src/lib/chat-shape");
  const sent = new Date("2026-12-06T10:00:00Z");
  assert.equal(EDIT_MINUTES, 15);
  assert.equal(stillEditable(sent, sent.getTime() + 14 * 60_000), true);
  assert.equal(stillEditable(sent, sent.getTime() + 15 * 60_000), true);
  assert.equal(stillEditable(sent, sent.getTime() + 15 * 60_000 + 1000), false);
  assert.equal(stillEditable(sent.toISOString(), sent.getTime() + 60 * 60_000), false);
});

test("a chat message shows its latest edit, marked edited; without edits it shows as sent", async () => {
  const { chatMessage } = await import("../../src/lib/chat-shape");
  const base = { id: "m1", senderId: "u", senderName: "Ada", kind: "TEXT", body: "Saturdy", details: {}, masked: false, createdAt: new Date("2026-12-06T10:00:00Z") };
  assert.equal(chatMessage(base).editedAt, null);
  const e = chatMessage({ ...base, edits: [{ body: "Saturday", masked: false, createdAt: new Date("2026-12-06T10:02:00Z") }] });
  assert.equal(e.body, "Saturday");
  assert.equal(e.editedAt, "2026-12-06T10:02:00.000Z");
});
