-- Staff shifts. Postgres, idempotent. Run BEFORE deploying the code that reads these tables.
-- Revert (after the old code is deployed): DROP TABLE IF EXISTS "StaffShiftAssignment"; DROP TABLE IF EXISTS "StaffShift";
CREATE TABLE IF NOT EXISTS "StaffShift" (
  "id" TEXT NOT NULL,
  "orgId" TEXT,
  "name" TEXT NOT NULL,
  "startTime" TEXT NOT NULL,
  "endTime" TEXT NOT NULL,
  "graceMinutes" INTEGER NOT NULL DEFAULT 10,
  "archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StaffShift_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "StaffShift_orgId_idx" ON "StaffShift"("orgId");
CREATE TABLE IF NOT EXISTS "StaffShiftAssignment" (
  "id" TEXT NOT NULL,
  "orgId" TEXT,
  "personKey" TEXT NOT NULL,
  "shiftId" TEXT,
  "effectiveFrom" TEXT NOT NULL,
  "startTime" TEXT NOT NULL DEFAULT '',
  "endTime" TEXT NOT NULL DEFAULT '',
  "graceMinutes" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StaffShiftAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StaffShiftAssignment_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "StaffShift"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "StaffShiftAssignment_personKey_effectiveFrom_key" ON "StaffShiftAssignment"("personKey", "effectiveFrom");
CREATE INDEX IF NOT EXISTS "StaffShiftAssignment_orgId_idx" ON "StaffShiftAssignment"("orgId");
CREATE INDEX IF NOT EXISTS "StaffShiftAssignment_shiftId_idx" ON "StaffShiftAssignment"("shiftId");
