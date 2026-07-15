BEGIN;

-- Campaign delivery is an additive outbox/ledger. Fail quickly instead of
-- waiting behind live campaign or inbox traffic.
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type WHERE typname = 'CampaignDeliveryStatus'
  ) THEN
    CREATE TYPE "CampaignDeliveryStatus" AS ENUM (
      'PENDING',
      'PROCESSING',
      'SENT',
      'DELIVERED',
      'OPENED',
      'CLICKED',
      'SKIPPED',
      'FAILED',
      'BOUNCED',
      'COMPLAINED',
      'CANCELLED'
    );
  END IF;
END $$;

ALTER TABLE "Campaign"
  ADD COLUMN IF NOT EXISTS "queuedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "dispatchScheduledAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "dispatchProviderMessageId" TEXT,
  ADD COLUMN IF NOT EXISTS "skippedCount" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "CampaignDelivery" (
  "id" TEXT NOT NULL,
  "status" "CampaignDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "channel" "MessageChannel" NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "runAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastAttemptAt" TIMESTAMP(3),
  "providerAttemptedAt" TIMESTAMP(3),
  "processedAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "openedAt" TIMESTAMP(3),
  "clickedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "bouncedAt" TIMESTAMP(3),
  "complainedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "providerMessageId" TEXT,
  "messageId" TEXT,
  "toAddress" TEXT NOT NULL,
  "fromAddress" TEXT NOT NULL,
  "replyToAddress" TEXT,
  "unsubscribeUrl" TEXT,
  "subject" TEXT,
  "body" TEXT NOT NULL,
  "htmlBody" TEXT,
  "skippedReason" TEXT,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "campaignId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "clientRecordId" TEXT,
  CONSTRAINT "CampaignDelivery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CampaignDelivery_idempotencyKey_key"
  ON "CampaignDelivery"("idempotencyKey");

CREATE UNIQUE INDEX IF NOT EXISTS "CampaignDelivery_providerMessageId_key"
  ON "CampaignDelivery"("providerMessageId");

CREATE UNIQUE INDEX IF NOT EXISTS "CampaignDelivery_messageId_key"
  ON "CampaignDelivery"("messageId");

CREATE UNIQUE INDEX IF NOT EXISTS "CampaignDelivery_campaignId_clientId_key"
  ON "CampaignDelivery"("campaignId", "clientId");

CREATE INDEX IF NOT EXISTS "CampaignDelivery_status_runAt_idx"
  ON "CampaignDelivery"("status", "runAt");

CREATE INDEX IF NOT EXISTS "CampaignDelivery_campaignId_status_runAt_idx"
  ON "CampaignDelivery"("campaignId", "status", "runAt");

CREATE INDEX IF NOT EXISTS "CampaignDelivery_studioId_status_runAt_idx"
  ON "CampaignDelivery"("studioId", "status", "runAt");

CREATE INDEX IF NOT EXISTS "CampaignDelivery_clientId_runAt_idx"
  ON "CampaignDelivery"("clientId", "runAt");

CREATE INDEX IF NOT EXISTS "CampaignDelivery_clientRecordId_idx"
  ON "CampaignDelivery"("clientRecordId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'CampaignDelivery_campaignId_fkey'
      AND conrelid = '"CampaignDelivery"'::regclass
  ) THEN
    ALTER TABLE "CampaignDelivery"
      ADD CONSTRAINT "CampaignDelivery_campaignId_fkey"
      FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id")
      ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'CampaignDelivery_studioId_fkey'
      AND conrelid = '"CampaignDelivery"'::regclass
  ) THEN
    ALTER TABLE "CampaignDelivery"
      ADD CONSTRAINT "CampaignDelivery_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id")
      ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'CampaignDelivery_clientRecordId_fkey'
      AND conrelid = '"CampaignDelivery"'::regclass
  ) THEN
    ALTER TABLE "CampaignDelivery"
      ADD CONSTRAINT "CampaignDelivery_clientRecordId_fkey"
      FOREIGN KEY ("clientRecordId") REFERENCES "Client"("id")
      ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'CampaignDelivery_messageId_fkey'
      AND conrelid = '"CampaignDelivery"'::regclass
  ) THEN
    ALTER TABLE "CampaignDelivery"
      ADD CONSTRAINT "CampaignDelivery_messageId_fkey"
      FOREIGN KEY ("messageId") REFERENCES "Message"("id")
      ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'CampaignDelivery_attempts_check'
      AND conrelid = '"CampaignDelivery"'::regclass
  ) THEN
    ALTER TABLE "CampaignDelivery"
      ADD CONSTRAINT "CampaignDelivery_attempts_check"
      CHECK ("attempts" >= 0) NOT VALID;
  END IF;
END $$;

-- This is a new empty ledger, so validation is bounded during the foundation
-- rollout and leaves no long-lived unvalidated constraints behind.
ALTER TABLE "CampaignDelivery"
  VALIDATE CONSTRAINT "CampaignDelivery_campaignId_fkey";
ALTER TABLE "CampaignDelivery"
  VALIDATE CONSTRAINT "CampaignDelivery_studioId_fkey";
ALTER TABLE "CampaignDelivery"
  VALIDATE CONSTRAINT "CampaignDelivery_clientRecordId_fkey";
ALTER TABLE "CampaignDelivery"
  VALIDATE CONSTRAINT "CampaignDelivery_messageId_fkey";
ALTER TABLE "CampaignDelivery"
  VALIDATE CONSTRAINT "CampaignDelivery_attempts_check";

ALTER TABLE public."CampaignDelivery" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."CampaignDelivery" FROM anon, authenticated;

COMMIT;
