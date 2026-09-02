-- Additive membership renewal dunning ledger.
-- This table is the durable audit trail and the database-enforced three-attempt cap.
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  CREATE TYPE "MembershipBillingAttemptStatus" AS ENUM (
    'SCHEDULED', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'SKIPPED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "MembershipFailureBucket" AS ENUM ('BLOCKED', 'PERMANENT', 'SOFT');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "MembershipRetryDecision" AS ENUM (
    'PAID',
    'MANUAL_REVIEW_REQUIRED',
    'PAYMENT_METHOD_REQUIRED',
    'AUTHENTICATION_REQUIRED',
    'RETRY_SCHEDULED',
    'SUBSCRIPTION_PAUSED',
    'RETRY_WINDOW_SKIPPED',
    'PROVIDER_OUTCOME_UNKNOWN'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "MembershipBillingAttempt" (
  "id" TEXT NOT NULL,
  "billingPeriodStart" TIMESTAMP(3) NOT NULL,
  "billingPeriodEnd" TIMESTAMP(3),
  "attemptNumber" INTEGER NOT NULL,
  "scheduledFor" TIMESTAMP(3) NOT NULL,
  "attemptedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "status" "MembershipBillingAttemptStatus" NOT NULL DEFAULT 'SCHEDULED',
  "declineCode" TEXT,
  "errorCode" TEXT,
  "outcomeType" TEXT,
  "failureBucket" "MembershipFailureBucket",
  "retryDecision" "MembershipRetryDecision",
  "unrecognizedCode" BOOLEAN NOT NULL DEFAULT false,
  "stripePaymentIntentId" TEXT,
  "stripeChargeId" TEXT,
  "memberNotificationSentAt" TIMESTAMP(3),
  "memberNotificationMessageId" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "clientBookingPlanId" TEXT NOT NULL,
  "paymentId" TEXT,
  CONSTRAINT "MembershipBillingAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MembershipBillingAttempt_attemptNumber_check"
    CHECK ("attemptNumber" BETWEEN 1 AND 3)
);

DO $$
BEGIN
  ALTER TABLE "MembershipBillingAttempt"
    ADD CONSTRAINT "MembershipBillingAttempt_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE
    NOT VALID;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "MembershipBillingAttempt"
    ADD CONSTRAINT "MembershipBillingAttempt_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE
    NOT VALID;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "MembershipBillingAttempt"
    ADD CONSTRAINT "MembershipBillingAttempt_clientBookingPlanId_fkey"
    FOREIGN KEY ("clientBookingPlanId") REFERENCES "ClientBookingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE
    NOT VALID;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "MembershipBillingAttempt"
    ADD CONSTRAINT "MembershipBillingAttempt_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE
    NOT VALID;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "MembershipBillingAttempt_plan_period_attempt_key"
  ON "MembershipBillingAttempt"("clientBookingPlanId", "billingPeriodStart", "attemptNumber");
CREATE UNIQUE INDEX IF NOT EXISTS "MembershipBillingAttempt_paymentId_key"
  ON "MembershipBillingAttempt"("paymentId");
CREATE UNIQUE INDEX IF NOT EXISTS "MembershipBillingAttempt_stripePaymentIntentId_key"
  ON "MembershipBillingAttempt"("stripePaymentIntentId");
CREATE INDEX IF NOT EXISTS "MembershipBillingAttempt_studioId_createdAt_idx"
  ON "MembershipBillingAttempt"("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "MembershipBillingAttempt_plan_period_idx"
  ON "MembershipBillingAttempt"("clientBookingPlanId", "billingPeriodStart");
CREATE INDEX IF NOT EXISTS "MembershipBillingAttempt_status_scheduledFor_idx"
  ON "MembershipBillingAttempt"("status", "scheduledFor");

ALTER TABLE "MembershipBillingAttempt" VALIDATE CONSTRAINT "MembershipBillingAttempt_studioId_fkey";
ALTER TABLE "MembershipBillingAttempt" VALIDATE CONSTRAINT "MembershipBillingAttempt_clientId_fkey";
ALTER TABLE "MembershipBillingAttempt" VALIDATE CONSTRAINT "MembershipBillingAttempt_clientBookingPlanId_fkey";
ALTER TABLE "MembershipBillingAttempt" VALIDATE CONSTRAINT "MembershipBillingAttempt_paymentId_fkey";

ALTER TABLE "MembershipBillingAttempt" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "MembershipBillingAttempt" FROM anon, authenticated;

COMMIT;
