-- Reposts: someone puts another person's property or reel in front of their followers on Housy.
CREATE TABLE "reposts" (
    "id" TEXT NOT NULL,
    "kind" "ContentKind" NOT NULL,
    "target_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reposts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reposts_kind_target_id_idx" ON "reposts"("kind", "target_id");
CREATE INDEX "reposts_user_id_created_at_idx" ON "reposts"("user_id", "created_at");
CREATE UNIQUE INDEX "reposts_kind_target_id_user_id_key" ON "reposts"("kind", "target_id", "user_id");

-- Reposts are public (they show on profiles and in followers' feeds); each person changes only their own.
ALTER TABLE "reposts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reposts" FORCE ROW LEVEL SECURITY;
CREATE POLICY read_all ON "reposts" FOR SELECT USING (true);
CREATE POLICY own_write ON "reposts" FOR ALL USING (user_id = app_current_user() OR app_platform_admin()) WITH CHECK (user_id = app_current_user() OR app_platform_admin());

-- Who has already been told about a repost, so taking it back and reposting again does not tell them twice.
CREATE TABLE "repost_notices" (
    "id" TEXT NOT NULL,
    "kind" "ContentKind" NOT NULL,
    "target_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "repost_notices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "repost_notices_kind_target_id_user_id_key" ON "repost_notices"("kind", "target_id", "user_id");
ALTER TABLE "repost_notices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "repost_notices" FORCE ROW LEVEL SECURITY;
CREATE POLICY own_all ON "repost_notices" FOR ALL USING (user_id = app_current_user() OR app_platform_admin()) WITH CHECK (user_id = app_current_user() OR app_platform_admin());
