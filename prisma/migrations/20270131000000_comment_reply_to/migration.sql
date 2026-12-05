-- The exact comment or reply a reply answers (parent_id is always the first comment of the thread), so each reply can
-- show how many replies it received.
ALTER TABLE "reel_comments" ADD COLUMN "reply_to_id" TEXT;
CREATE INDEX "reel_comments_reply_to_id_idx" ON "reel_comments"("reply_to_id");
