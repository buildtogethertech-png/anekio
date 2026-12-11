-- Anekio partner program applications (anekio.com/partners). Postgres, idempotent.
-- Revert (after the old code is deployed): DROP TABLE IF EXISTS "PartnerApplication";
CREATE TABLE IF NOT EXISTS "PartnerApplication" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "email" TEXT NOT NULL DEFAULT '',
  "city" TEXT NOT NULL DEFAULT '',
  "role" TEXT NOT NULL DEFAULT 'OTHER',
  "schoolName" TEXT NOT NULL DEFAULT '',
  "schoolsKnown" TEXT NOT NULL DEFAULT '',
  "firstSchools" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'NEW',
  "code" TEXT NOT NULL DEFAULT '',
  "notes" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PartnerApplication_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PartnerApplication_createdAt_idx" ON "PartnerApplication"("createdAt");
CREATE INDEX IF NOT EXISTS "PartnerApplication_phone_idx" ON "PartnerApplication"("phone");
