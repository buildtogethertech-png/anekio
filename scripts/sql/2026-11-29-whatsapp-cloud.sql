-- Anekio: WhatsApp Cloud API (Meta direct) connections and message events.
-- Postgres. Safe to run more than once: only adds two tables; nothing existing is changed.
-- Run on the server BEFORE deploying the code that uses it.

CREATE TABLE IF NOT EXISTS "WhatsAppConnection" (
  "id"             TEXT         NOT NULL,
  "orgId"          TEXT,
  "wabaId"         TEXT         NOT NULL,
  "phoneNumberId"  TEXT         NOT NULL,
  "businessId"     TEXT         NOT NULL DEFAULT '',
  "displayPhone"   TEXT         NOT NULL DEFAULT '',
  "verifiedName"   TEXT         NOT NULL DEFAULT '',
  "coexistence"    BOOLEAN      NOT NULL DEFAULT false,
  "encryptedToken" TEXT         NOT NULL DEFAULT '',
  "encryptedPin"   TEXT         NOT NULL DEFAULT '',
  "status"         TEXT         NOT NULL DEFAULT 'CONNECTED',
  "lastError"      TEXT         NOT NULL DEFAULT '',
  "connectedBy"    TEXT         NOT NULL DEFAULT '',
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WhatsAppConnection_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "WhatsAppConnection_phoneNumberId_key" ON "WhatsAppConnection"("phoneNumberId");
CREATE INDEX IF NOT EXISTS "WhatsAppConnection_orgId_idx" ON "WhatsAppConnection"("orgId");

CREATE TABLE IF NOT EXISTS "WhatsAppEvent" (
  "id"            TEXT         NOT NULL,
  "phoneNumberId" TEXT         NOT NULL DEFAULT '',
  "kind"          TEXT         NOT NULL,
  "waMessageId"   TEXT         NOT NULL DEFAULT '',
  "status"        TEXT         NOT NULL DEFAULT '',
  "peerPhone"     TEXT         NOT NULL DEFAULT '',
  "template"      TEXT         NOT NULL DEFAULT '',
  "body"          TEXT         NOT NULL DEFAULT '',
  "error"         TEXT         NOT NULL DEFAULT '',
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WhatsAppEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "WhatsAppEvent_waMessageId_idx" ON "WhatsAppEvent"("waMessageId");
CREATE INDEX IF NOT EXISTS "WhatsAppEvent_createdAt_idx" ON "WhatsAppEvent"("createdAt");
