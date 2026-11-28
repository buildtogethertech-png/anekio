-- Anekio: one-time add-ons (onboarding charge, training visit, devices) on payment links.
-- Postgres. Safe to run more than once: only adds a table and columns; nothing is dropped or rewritten.
-- Run on the server BEFORE deploying the code that uses it (the new code reads these columns).

-- 1) Add-on catalog (prices include GST)
CREATE TABLE IF NOT EXISTS "SaasAddon" (
  "id"        TEXT         NOT NULL,
  "name"      TEXT         NOT NULL,
  "amount"    INTEGER      NOT NULL,
  "perUnit"   BOOLEAN      NOT NULL DEFAULT false,
  "note"      TEXT         NOT NULL DEFAULT '',
  "active"    BOOLEAN      NOT NULL DEFAULT true,
  "createdBy" TEXT         NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaasAddon_pkey" PRIMARY KEY ("id")
);

-- 2) Add-ons chosen on a payment link (priced when the link was made)
ALTER TABLE "SaasCoupon" ADD COLUMN IF NOT EXISTS "addonsJson" TEXT NOT NULL DEFAULT '[]';

-- 3) Add-ons in a payment, kept apart from the plan price
ALTER TABLE "SaasPayment" ADD COLUMN IF NOT EXISTS "addonsJson"  TEXT    NOT NULL DEFAULT '[]';
ALTER TABLE "SaasPayment" ADD COLUMN IF NOT EXISTS "addonsTotal" INTEGER NOT NULL DEFAULT 0;
