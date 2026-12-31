-- One person, two shifts. Postgres, idempotent. Run BEFORE deploying the code that reads these columns.
-- Older code ignores them, so rolling the code back needs no change here.
ALTER TABLE "StaffShiftAssignment" ADD COLUMN IF NOT EXISTS "moreJson" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StaffDay" ADD COLUMN IF NOT EXISTS "shiftMarksJson" TEXT NOT NULL DEFAULT '';
