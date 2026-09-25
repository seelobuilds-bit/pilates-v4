-- Payment receipts (RRF-026): one row per payment once CURRENT has emailed its
-- receipt, so automatic receipt emails go out once and staff can see when a
-- receipt was last sent. Additive only: one new table, no foreign keys, nothing
-- else changes. Until this exists the app sends no automatic receipts and staff
-- resends are not recorded, so it can be applied before or after the release.
CREATE TABLE IF NOT EXISTS "PaymentReceipt" (
  "id" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SENDING',
  "autoSentAt" TIMESTAMP(3),
  "lastSentAt" TIMESTAMP(3),
  "lastSentTo" TEXT,
  "lastSentBy" TEXT,
  "lastMessageId" TEXT,
  "sendCount" INTEGER NOT NULL DEFAULT 0,
  "failedAttempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaymentReceipt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentReceipt_paymentId_key"
  ON "PaymentReceipt" ("paymentId");

CREATE INDEX IF NOT EXISTS "PaymentReceipt_studioId_createdAt_idx"
  ON "PaymentReceipt" ("studioId", "createdAt");

CREATE INDEX IF NOT EXISTS "PaymentReceipt_clientId_idx"
  ON "PaymentReceipt" ("clientId");

ALTER TABLE public."PaymentReceipt" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentReceipt" FROM anon, authenticated;
