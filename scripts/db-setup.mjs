// Prepare the database before each deploy (deploy/ubuntu/deploy.sh runs this through `npm run db:setup`).
//  1. Create or update the restricted runtime role "estate_app" (no superuser, cannot bypass row-level security).
//  2. Apply pending migrations as the database owner.
//  3. Grant the runtime role access to every table, keeping the audit log and payments append-only.
//
// Environment:
//  - MIGRATION_DATABASE_URL, or the owner connection to PostgreSQL
//    (DATABASE_URL_UNPOOLED or POSTGRES_URL_NON_POOLING). Must be a direct, non-pooled connection.
//  - APP_DB_PASSWORD: password for estate_app, at least 24 characters.
import { execFileSync } from "node:child_process";

const ownerUrl =
  process.env.MIGRATION_DATABASE_URL ||
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.POSTGRES_URL_NON_POOLING;
const appPassword = process.env.APP_DB_PASSWORD ?? "";

function fail(message) {
  console.error(`\ndb-setup: ${message}\n`);
  process.exit(1);
}

if (!ownerUrl) fail("No owner database connection. Set MIGRATION_DATABASE_URL (or DATABASE_URL) to the database owner's connection.");
if (appPassword.length < 24) fail("Set APP_DB_PASSWORD to a random password of at least 24 characters.");
if (/['\\]/.test(appPassword)) fail("APP_DB_PASSWORD must not contain quotes or backslashes.");

function execSql(sql, label) {
  console.log(`db-setup: ${label}`);
  // Prisma 7 takes the connection from prisma.config.ts, which reads DATABASE_URL: the owner's connection here.
  execFileSync("npx", ["prisma", "db", "execute", "--stdin"], { input: sql, env: { ...process.env, DATABASE_URL: ownerUrl }, stdio: ["pipe", "inherit", "inherit"] });
}

execSql(`
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'estate_app') THEN
    CREATE ROLE estate_app LOGIN PASSWORD '${appPassword}' NOSUPERUSER NOBYPASSRLS;
  ELSE
    ALTER ROLE estate_app WITH LOGIN PASSWORD '${appPassword}';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO estate_app', current_database());
END $$;
`, "runtime role ready");

console.log("db-setup: applying migrations");
execFileSync("npx", ["prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: ownerUrl }, stdio: "inherit" });

// Tables the application may add to but never change or delete: the audit trail and financial records.
const APPEND_ONLY = [
  "activity_log", "correspondence_actions", "verification_provider_application_events", "verification_case_activities", "blocked_identities",
  "rent_payments", "receipts", "receipt_reconciliations", "receipt_reversals", "deposit_entries",
  "lease_notices", "lease_handovers", "service_collections", "service_collection_reversals", "obligation_filings", "evidence_photos", "work_order_events", "inventory_movements", "project_forecasts", "project_stock_uses", "site_inspections", "progress_updates", "project_documents", "deal_events", "deal_documents", "deal_payments", "subscription_events", "collab_events", "collab_comments", "collab_comment_edits", "messages", "message_edits", "reward_ledger", "vacancy_events", "review_events", "reputation_snapshots", "award_entries", "notification_log", "payment_events", "finance_entries", "ad_clicks", "ai_runs", "contractor_payout_events",
];

execSql(`
GRANT USAGE ON SCHEMA public TO estate_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO estate_app;
${APPEND_ONLY.map((t) => `REVOKE UPDATE, DELETE ON ${t} FROM estate_app;`).join("\n")}
REVOKE ALL ON _prisma_migrations FROM estate_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO estate_app;
`, "runtime role privileges granted");

console.log("db-setup: done");
