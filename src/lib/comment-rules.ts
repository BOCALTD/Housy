/**
 * Comment threads, the same everywhere people comment (reels, workspaces): a comment, the replies under it (one level,
 * oldest first so a conversation reads top to bottom), likes, and who wrote what. No database here.
 */
export type ThreadRow = { id: string; parentId: string | null; authorName: string; authorId: string; body: string; createdAt: Date | string; avatar?: string | null; replyToId?: string | null; editedAt?: Date | string | null };
export type ThreadComment = {
  id: string; parentId: string | null; authorName: string; body: string; createdAt: string;
  /** The author's profile photo address, when they have one. */
  avatar?: string | null;
  /** The comment or reply this one answers, when it is a reply. */
  replyToId?: string | null;
  /** When the author last edited it (shown as "edited"). */
  editedAt?: string | null;
  likes: number; liked: boolean; mine: boolean; replies: ThreadComment[];
};

/** Group flat rows into threads. Top-level comments keep the order given; replies are oldest first. */
export function buildThreads(rows: ThreadRow[], likeCounts: Map<string, number>, likedByMe: Set<string>, viewerId: string | null, order: "newest" | "oldest" = "newest"): ThreadComment[] {
  const shape = (r: ThreadRow): ThreadComment => ({
    id: r.id, parentId: r.parentId, authorName: r.authorName, body: r.body, createdAt: new Date(r.createdAt).toISOString(), avatar: r.avatar ?? null, replyToId: r.replyToId ?? null, editedAt: r.editedAt ? new Date(r.editedAt).toISOString() : null,
    likes: likeCounts.get(r.id) ?? 0, liked: likedByMe.has(r.id), mine: !!viewerId && r.authorId === viewerId, replies: [],
  });
  const time = (r: ThreadRow) => new Date(r.createdAt).getTime();
  const tops = rows.filter((r) => !r.parentId).sort((a, b) => (order === "newest" ? time(b) - time(a) : time(a) - time(b)));
  const byId = new Map(tops.map((r) => [r.id, shape(r)]));
  for (const r of rows.filter((r) => r.parentId).sort((a, b) => time(a) - time(b))) byId.get(r.parentId!)?.replies.push(shape(r));
  return tops.map((r) => byId.get(r.id)!);
}

/** A reply always hangs off the first comment of its thread, so threads stay one level deep. */
export function threadRoot(parent: { id: string; parentId: string | null }): string {
  return parent.parentId ?? parent.id;
}

/** Replying to a reply names the person, so it is clear who is being answered ("@Ada …"), unless the text already does. */
export function withMention(body: string, replyingTo: { authorName: string; isReply: boolean }): string {
  const name = replyingTo.authorName.replace(/\[[^\]]*\]/g, " ").trim().split(/\s+/)[0];
  if (!replyingTo.isReply || !name) return body;
  return body.trimStart().toLowerCase().startsWith(`@${name.toLowerCase()}`) ? body : `@${name} ${body.trimStart()}`;
}

/** Someone typing in the comments: their short name, and who they are replying to (null for a new comment). */
export type CommentTyper = { name: string; replyTo: string | null };

/** "Ada is typing a comment…", "Ada is typing a reply to Femi…", "Ada and Femi are typing…". */
export function typingLine(t: CommentTyper[]): string {
  if (!t.length) return "";
  if (t.length === 1) return `${t[0].name} is typing ${t[0].replyTo ? `a reply to ${t[0].replyTo}` : "a comment"}…`;
  const names = t.map((x) => x.name);
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are typing…`;
}
