DO $$ BEGIN
  CREATE TYPE "LaunchEmailAudience" AS ENUM ('CLIENT', 'TEACHER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "LaunchEmailRunStatus" AS ENUM ('DRY_RUN', 'TEST_SENT', 'CONFIRMED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "LaunchEmailRecipientStatus" AS ENUM ('PENDING', 'DRY_RUN', 'SENT', 'BLOCKED', 'FAILED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "LaunchEmailAuditRun" (
  "id" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "studioSubdomain" TEXT NOT NULL,
  "audience" "LaunchEmailAudience" NOT NULL,
  "status" "LaunchEmailRunStatus" NOT NULL DEFAULT 'DRY_RUN',
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "testRecipientEmail" TEXT,
  "confirmationPhrase" TEXT NOT NULL,
  "providerSend" BOOLEAN NOT NULL DEFAULT false,
  "totalRecipients" INTEGER NOT NULL DEFAULT 0,
  "sentCount" INTEGER NOT NULL DEFAULT 0,
  "blockedCount" INTEGER NOT NULL DEFAULT 0,
  "failedCount" INTEGER NOT NULL DEFAULT 0,
  "setupCompletedCount" INTEGER NOT NULL DEFAULT 0,
  "createdByUserId" TEXT,
  "confirmedByUserId" TEXT,
  "confirmedAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LaunchEmailAuditRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "LaunchEmailAuditRecipient" (
  "id" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "audience" "LaunchEmailAudience" NOT NULL,
  "targetId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "status" "LaunchEmailRecipientStatus" NOT NULL DEFAULT 'PENDING',
  "messageId" TEXT,
  "error" TEXT,
  "sentAt" TIMESTAMP(3),
  "setupTokenExpiry" TIMESTAMP(3),
  "setupCompletedAt" TIMESTAMP(3),
  "resendCount" INTEGER NOT NULL DEFAULT 0,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LaunchEmailAuditRecipient_pkey" PRIMARY KEY ("id")
);

DO $$ BEGIN
  ALTER TABLE "LaunchEmailAuditRecipient"
    ADD CONSTRAINT "LaunchEmailAuditRecipient_runId_fkey"
    FOREIGN KEY ("runId") REFERENCES "LaunchEmailAuditRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "LaunchEmailAuditRun_studioId_audience_createdAt_idx"
  ON "LaunchEmailAuditRun"("studioId", "audience", "createdAt");
CREATE INDEX IF NOT EXISTS "LaunchEmailAuditRun_studioSubdomain_audience_createdAt_idx"
  ON "LaunchEmailAuditRun"("studioSubdomain", "audience", "createdAt");
CREATE INDEX IF NOT EXISTS "LaunchEmailAuditRecipient_runId_status_idx"
  ON "LaunchEmailAuditRecipient"("runId", "status");
CREATE INDEX IF NOT EXISTS "LaunchEmailAuditRecipient_audience_targetId_createdAt_idx"
  ON "LaunchEmailAuditRecipient"("audience", "targetId", "createdAt");
CREATE INDEX IF NOT EXISTS "LaunchEmailAuditRecipient_email_idx"
  ON "LaunchEmailAuditRecipient"("email");

ALTER TABLE "LaunchEmailAuditRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LaunchEmailAuditRecipient" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "LaunchEmailAuditRun" FROM anon, authenticated;
REVOKE ALL ON TABLE "LaunchEmailAuditRecipient" FROM anon, authenticated;
