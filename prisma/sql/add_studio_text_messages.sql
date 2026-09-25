-- Text messages from each studio's own Twilio account (CURRENT admin > Studios > Communications).
-- Additive only: eight nullable columns on "StudioSmsConfig" and one new log table.
-- Safe to run twice. Texts stay off for every studio until CURRENT connects and tests an account,
-- and the app never touches these objects for a studio whose "Text messages" switch is off.
ALTER TABLE "StudioSmsConfig" ADD COLUMN IF NOT EXISTS "accountLabel" TEXT;
ALTER TABLE "StudioSmsConfig" ADD COLUMN IF NOT EXISTS "accountType" TEXT;
ALTER TABLE "StudioSmsConfig" ADD COLUMN IF NOT EXISTS "connectedAt" TIMESTAMP(3);
ALTER TABLE "StudioSmsConfig" ADD COLUMN IF NOT EXISTS "lastTestAt" TIMESTAMP(3);
ALTER TABLE "StudioSmsConfig" ADD COLUMN IF NOT EXISTS "lastTestTo" TEXT;
ALTER TABLE "StudioSmsConfig" ADD COLUMN IF NOT EXISTS "lastTestStatus" TEXT;
ALTER TABLE "StudioSmsConfig" ADD COLUMN IF NOT EXISTS "lastTestError" TEXT;
ALTER TABLE "StudioSmsConfig" ADD COLUMN IF NOT EXISTS "lastTestSid" TEXT;

CREATE TABLE IF NOT EXISTS "StudioTextMessage" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "direction" TEXT NOT NULL DEFAULT 'OUTBOUND',
  "status" TEXT NOT NULL,
  "skipReason" TEXT,
  "toNumber" TEXT,
  "fromSender" TEXT,
  "body" TEXT,
  "segments" INTEGER NOT NULL DEFAULT 0,
  "providerSid" TEXT,
  "errorCode" TEXT,
  "errorMessage" TEXT,
  "dedupeKey" TEXT,
  "clientId" TEXT,
  "bookingId" TEXT,
  "classSessionId" TEXT,
  "messageId" TEXT,
  "sentAt" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "StudioTextMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudioTextMessage_providerSid_key"
  ON "StudioTextMessage" ("providerSid");

CREATE UNIQUE INDEX IF NOT EXISTS "StudioTextMessage_studioId_dedupeKey_key"
  ON "StudioTextMessage" ("studioId", "dedupeKey");

CREATE INDEX IF NOT EXISTS "StudioTextMessage_studioId_createdAt_idx"
  ON "StudioTextMessage" ("studioId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StudioTextMessage_studioId_fkey') THEN
    ALTER TABLE "StudioTextMessage"
      ADD CONSTRAINT "StudioTextMessage_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE public."StudioTextMessage" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioTextMessage" FROM anon, authenticated;
