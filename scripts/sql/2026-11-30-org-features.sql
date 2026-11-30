-- Per-school beta switches set in Anekio Admin (e.g. WhatsApp from the school's own number).
-- Postgres, idempotent. Revert (after the old code is deployed): ALTER TABLE "SaasOrg" DROP COLUMN IF EXISTS "features";
ALTER TABLE "SaasOrg" ADD COLUMN IF NOT EXISTS "features" TEXT NOT NULL DEFAULT '[]';
