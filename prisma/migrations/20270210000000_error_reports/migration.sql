-- Crash reports: errors people hit in the browser or that the server raised, grouped by what went wrong and where.
CREATE TYPE "ErrorSource" AS ENUM ('BROWSER', 'SERVER');

CREATE TABLE "error_reports" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "source" "ErrorSource" NOT NULL,
    "message" TEXT NOT NULL,
    "stack" TEXT NOT NULL DEFAULT '',
    "path" TEXT NOT NULL DEFAULT '',
    "device" TEXT NOT NULL DEFAULT '',
    "browser" TEXT NOT NULL DEFAULT '',
    "digest" TEXT NOT NULL DEFAULT '',
    "count" INTEGER NOT NULL DEFAULT 1,
    "people" INTEGER NOT NULL DEFAULT 0,
    "last_user_id" TEXT,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "resolved_by_id" TEXT,

    CONSTRAINT "error_reports_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "error_reports_fingerprint_key" ON "error_reports"("fingerprint");
CREATE INDEX "error_reports_resolved_at_last_seen_at_idx" ON "error_reports"("resolved_at", "last_seen_at");

ALTER TABLE "error_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "error_reports" FORCE ROW LEVEL SECURITY;
-- Only platform administrators (and the server's own system context, which runs as one) read or write these.
CREATE POLICY admin_all ON "error_reports" FOR ALL USING (app_platform_admin()) WITH CHECK (app_platform_admin());
