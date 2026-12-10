-- Phones running the Housy app: the push token Firebase (Android) or Apple (iPhone) gave the app, so notifications reach
-- the app as well as browsers.
CREATE TYPE "AppPlatform" AS ENUM ('ANDROID', 'IOS');

CREATE TABLE "app_push_devices" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "platform" "AppPlatform" NOT NULL,
    "token" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT '',
    "failures" INTEGER NOT NULL DEFAULT 0,
    "last_success_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_push_devices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "app_push_devices_token_key" ON "app_push_devices"("token");
CREATE INDEX "app_push_devices_user_id_idx" ON "app_push_devices"("user_id");
ALTER TABLE "app_push_devices" ADD CONSTRAINT "app_push_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "app_push_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app_push_devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY own_all ON "app_push_devices" FOR ALL USING (user_id = app_current_user() OR app_platform_admin()) WITH CHECK (user_id = app_current_user() OR app_platform_admin());
