-- Additive, fail-closed membership arrangement links.
-- This migration creates no links, payments, plans, credits, or charges.
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  CREATE TYPE "MembershipArrangementStatus" AS ENUM (
    'READY', 'OPENED', 'PROCESSING', 'COMPLETED', 'EXPIRED', 'CANCELLED', 'MANUAL_REVIEW'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "MembershipArrangementAction" AS ENUM (
    'RESTART_MEMBERSHIP', 'COLLECT_HISTORIC_AND_RESTART', 'COLLECT_HISTORIC_ONLY'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "MembershipArrangementCreditMode" AS ENUM (
    'GRANT_ON_PAYMENT', 'ALREADY_APPLIED_NO_GRANT'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "MembershipArrangement" (
  "id" TEXT NOT NULL,
  "status" "MembershipArrangementStatus" NOT NULL DEFAULT 'READY',
  "action" "MembershipArrangementAction" NOT NULL,
  "creditMode" "MembershipArrangementCreditMode" NOT NULL DEFAULT 'GRANT_ON_PAYMENT',
  "tokenHash" TEXT NOT NULL,
  "tokenLastFour" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "offerId" TEXT NOT NULL,
  "offerLabel" TEXT NOT NULL,
  "offerDescription" TEXT,
  "currency" TEXT NOT NULL,
  "membershipAmountMinor" INTEGER NOT NULL,
  "historicAmountMinor" INTEGER NOT NULL DEFAULT 0,
  "totalAmountMinor" INTEGER NOT NULL,
  "historicReason" TEXT,
  "creditsPerInterval" INTEGER NOT NULL,
  "billingInterval" TEXT NOT NULL,
  "billingIntervalCount" INTEGER NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "intervalEndsAt" TIMESTAMP(3) NOT NULL,
  "nextChargeAt" TIMESTAMP(3) NOT NULL,
  "offerSnapshot" JSONB NOT NULL,
  "existingPlanSnapshot" JSONB,
  "oldBillingConfirmedStopped" BOOLEAN NOT NULL DEFAULT false,
  "openedAt" TIMESTAMP(3),
  "checkoutStartedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "locationId" TEXT NOT NULL,
  "classTypeId" TEXT NOT NULL,
  "existingPlanId" TEXT,
  "resultPlanId" TEXT,
  "paymentId" TEXT,
  "createdByUserId" TEXT,
  CONSTRAINT "MembershipArrangement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MembershipArrangement_amounts_check" CHECK (
    "membershipAmountMinor" >= 0 AND
    "historicAmountMinor" >= 0 AND
    "totalAmountMinor" > 0 AND
    "totalAmountMinor" = "membershipAmountMinor" + "historicAmountMinor"
  ),
  CONSTRAINT "MembershipArrangement_action_amounts_check" CHECK (
    (
      "action" = 'RESTART_MEMBERSHIP' AND
      "membershipAmountMinor" > 0 AND
      "historicAmountMinor" = 0
    ) OR (
      "action" = 'COLLECT_HISTORIC_AND_RESTART' AND
      "membershipAmountMinor" > 0 AND
      "historicAmountMinor" > 0
    ) OR (
      "action" = 'COLLECT_HISTORIC_ONLY' AND
      "membershipAmountMinor" = 0 AND
      "historicAmountMinor" > 0
    )
  ),
  CONSTRAINT "MembershipArrangement_interval_check" CHECK (
    "creditsPerInterval" > 0 AND
    "billingInterval" IN ('week', 'month') AND
    "billingIntervalCount" > 0 AND
    "intervalEndsAt" > "startsAt" AND
    "nextChargeAt" = "intervalEndsAt" AND
    "expiresAt" > "createdAt"
  ),
  CONSTRAINT "MembershipArrangement_token_check" CHECK (
    char_length("tokenHash") = 64 AND char_length("tokenLastFour") = 4
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "MembershipArrangement_tokenHash_key"
  ON "MembershipArrangement"("tokenHash");
CREATE UNIQUE INDEX IF NOT EXISTS "MembershipArrangement_resultPlanId_key"
  ON "MembershipArrangement"("resultPlanId");
CREATE UNIQUE INDEX IF NOT EXISTS "MembershipArrangement_paymentId_key"
  ON "MembershipArrangement"("paymentId");
CREATE UNIQUE INDEX IF NOT EXISTS "MembershipArrangement_one_open_client_key"
  ON "MembershipArrangement"("studioId", "clientId")
  WHERE "status" IN ('READY', 'OPENED', 'PROCESSING');
CREATE INDEX IF NOT EXISTS "MembershipArrangement_studioId_status_createdAt_idx"
  ON "MembershipArrangement"("studioId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "MembershipArrangement_clientId_status_createdAt_idx"
  ON "MembershipArrangement"("clientId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "MembershipArrangement_expiresAt_status_idx"
  ON "MembershipArrangement"("expiresAt", "status");
CREATE INDEX IF NOT EXISTS "MembershipArrangement_existingPlanId_idx"
  ON "MembershipArrangement"("existingPlanId");

DO $$ BEGIN
  ALTER TABLE "MembershipArrangement" ADD CONSTRAINT "MembershipArrangement_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "MembershipArrangement" ADD CONSTRAINT "MembershipArrangement_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "MembershipArrangement" ADD CONSTRAINT "MembershipArrangement_locationId_fkey"
    FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "MembershipArrangement" ADD CONSTRAINT "MembershipArrangement_classTypeId_fkey"
    FOREIGN KEY ("classTypeId") REFERENCES "ClassType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "MembershipArrangement" ADD CONSTRAINT "MembershipArrangement_existingPlanId_fkey"
    FOREIGN KEY ("existingPlanId") REFERENCES "ClientBookingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "MembershipArrangement" ADD CONSTRAINT "MembershipArrangement_resultPlanId_fkey"
    FOREIGN KEY ("resultPlanId") REFERENCES "ClientBookingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "MembershipArrangement" ADD CONSTRAINT "MembershipArrangement_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "MembershipArrangement" ADD CONSTRAINT "MembershipArrangement_createdByUserId_fkey"
    FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "MembershipArrangement" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "MembershipArrangement" FROM anon, authenticated;

COMMIT;
