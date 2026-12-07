-- Anekio: one fee receipt for a payment that covers several children of one parent.
-- Postgres. Safe to run more than once: only adds a nullable column, an index and a foreign key.
-- Run on the server BEFORE deploying the code that uses it (the new code reads this column).

ALTER TABLE "FeeReceipt" ADD COLUMN IF NOT EXISTS "parentId" TEXT;

CREATE INDEX IF NOT EXISTS "FeeReceipt_parentId_idx" ON "FeeReceipt"("parentId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FeeReceipt_parentId_fkey') THEN
    ALTER TABLE "FeeReceipt"
      ADD CONSTRAINT "FeeReceipt_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Parent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
