DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AutomationJobStatus') THEN
    CREATE TYPE "AutomationJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'SKIPPED', 'CANCELLED', 'FAILED');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS "AutomationJob" (
  "id" TEXT NOT NULL,
  "status" "AutomationJobStatus" NOT NULL DEFAULT 'PENDING',
  "trigger" "AutomationTrigger" NOT NULL,
  "channel" "MessageChannel" NOT NULL,
  "stepId" TEXT NOT NULL,
  "stepOrder" INTEGER NOT NULL,
  "subject" TEXT,
  "body" TEXT NOT NULL,
  "htmlBody" TEXT,
  "templateVars" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "triggeredAt" TIMESTAMP(3) NOT NULL,
  "runAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastAttemptAt" TIMESTAMP(3),
  "processedAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "dispatchScheduledAt" TIMESTAMP(3),
  "dispatchProviderMessageId" TEXT,
  "skippedReason" TEXT,
  "error" TEXT,
  "stopOnBooking" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "automationId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "bookingId" TEXT,
  "classSessionId" TEXT,
  "teacherReviewId" TEXT,
  CONSTRAINT "AutomationJob_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AutomationJob_idempotencyKey_key" ON "AutomationJob"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "AutomationJob_status_runAt_idx" ON "AutomationJob"("status", "runAt");
CREATE INDEX IF NOT EXISTS "AutomationJob_automationId_status_runAt_idx" ON "AutomationJob"("automationId", "status", "runAt");
CREATE INDEX IF NOT EXISTS "AutomationJob_studioId_status_runAt_idx" ON "AutomationJob"("studioId", "status", "runAt");
CREATE INDEX IF NOT EXISTS "AutomationJob_clientId_runAt_idx" ON "AutomationJob"("clientId", "runAt");
CREATE INDEX IF NOT EXISTS "AutomationJob_bookingId_idx" ON "AutomationJob"("bookingId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'AutomationJob_studioId_fkey'
  ) THEN
    ALTER TABLE "AutomationJob"
      ADD CONSTRAINT "AutomationJob_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'AutomationJob_automationId_fkey'
  ) THEN
    ALTER TABLE "AutomationJob"
      ADD CONSTRAINT "AutomationJob_automationId_fkey"
      FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'AutomationJob_clientId_fkey'
  ) THEN
    ALTER TABLE "AutomationJob"
      ADD CONSTRAINT "AutomationJob_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'AutomationJob_bookingId_fkey'
  ) THEN
    ALTER TABLE "AutomationJob"
      ADD CONSTRAINT "AutomationJob_bookingId_fkey"
      FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'AutomationJob_classSessionId_fkey'
  ) THEN
    ALTER TABLE "AutomationJob"
      ADD CONSTRAINT "AutomationJob_classSessionId_fkey"
      FOREIGN KEY ("classSessionId") REFERENCES "ClassSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'AutomationJob_teacherReviewId_fkey'
  ) THEN
    ALTER TABLE "AutomationJob"
      ADD CONSTRAINT "AutomationJob_teacherReviewId_fkey"
      FOREIGN KEY ("teacherReviewId") REFERENCES "TeacherReview"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END
$$;

ALTER TABLE "AutomationJob"
  ADD COLUMN IF NOT EXISTS "dispatchScheduledAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "dispatchProviderMessageId" TEXT;
