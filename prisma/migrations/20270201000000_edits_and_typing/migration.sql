-- Editing. Reel comments are edited in place (they record when, and keep earlier wording privately). Chat messages and
-- workspace comments are append-only records, so an edit is a new row beside the original: everyone sees the latest
-- wording marked "edited", and the original and every version stay as they were for reports and moderation.
ALTER TABLE "reel_comments" ADD COLUMN "edited_at" TIMESTAMP(3);
ALTER TABLE "reel_comments" ADD COLUMN "edit_history" JSONB NOT NULL DEFAULT '[]';

CREATE TABLE "message_edits" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "editor_id" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "masked" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "message_edits_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "message_edits_message_id_created_at_idx" ON "message_edits"("message_id", "created_at");
CREATE INDEX "message_edits_conversation_id_created_at_idx" ON "message_edits"("conversation_id", "created_at");
ALTER TABLE "message_edits" ADD CONSTRAINT "message_edits_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "message_edits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "message_edits" FORCE ROW LEVEL SECURITY;
-- Members of the conversation read edits; only the sender of the message adds one.
CREATE POLICY member_select ON "message_edits" FOR SELECT USING (conv_member(conversation_id) OR app_platform_admin());
CREATE POLICY sender_insert ON "message_edits" FOR INSERT WITH CHECK (
  editor_id = app_current_user() AND conv_member(conversation_id)
  AND EXISTS (SELECT 1 FROM messages m WHERE m.id = message_id AND m.sender_id = app_current_user() AND m.conversation_id = message_edits.conversation_id)
);

CREATE TABLE "collab_comment_edits" (
    "id" TEXT NOT NULL,
    "comment_id" TEXT NOT NULL,
    "collaboration_id" TEXT NOT NULL,
    "editor_id" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "collab_comment_edits_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "collab_comment_edits_comment_id_created_at_idx" ON "collab_comment_edits"("comment_id", "created_at");
ALTER TABLE "collab_comment_edits" ADD CONSTRAINT "collab_comment_edits_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "collab_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collab_comment_edits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "collab_comment_edits" FORCE ROW LEVEL SECURITY;
-- The same parties as the workspace's comments; only the comment's author adds an edit.
CREATE POLICY party_select ON "collab_comment_edits" FOR SELECT USING (EXISTS (SELECT 1 FROM collaborations c WHERE c.id = collab_comment_edits.collaboration_id));
CREATE POLICY author_insert ON "collab_comment_edits" FOR INSERT WITH CHECK (
  editor_id = app_current_user()
  AND EXISTS (SELECT 1 FROM collab_comments k WHERE k.id = comment_id AND k.author_id = app_current_user() AND k.collaboration_id = collab_comment_edits.collaboration_id)
);

-- Who is typing a comment or a reply right now, shown to others with the comments open for a few seconds after.
CREATE TABLE "comment_typing" (
    "id" TEXT NOT NULL,
    "target_kind" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "reply_to_name" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "comment_typing_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "comment_typing_target_kind_target_id_user_id_key" ON "comment_typing"("target_kind", "target_id", "user_id");
CREATE INDEX "comment_typing_target_kind_target_id_at_idx" ON "comment_typing"("target_kind", "target_id", "at");
ALTER TABLE "comment_typing" ADD CONSTRAINT "comment_typing_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comment_typing" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "comment_typing" FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_admin ON "comment_typing" FOR ALL USING (app_platform_admin()) WITH CHECK (app_platform_admin());
