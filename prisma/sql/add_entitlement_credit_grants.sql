ALTER TABLE "ClientBookingPlan"
  ADD COLUMN IF NOT EXISTS "creditsPerInterval" INTEGER,
  ADD COLUMN IF NOT EXISTS "creditsUsedInInterval" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "billingInterval" TEXT,
  ADD COLUMN IF NOT EXISTS "billingIntervalCount" INTEGER,
  ADD COLUMN IF NOT EXISTS "startDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "endDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "currentIntervalStart" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "currentIntervalEnd" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "lastBillingAttemptAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "failedBillingAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "billingFailureMessage" TEXT,
  ADD COLUMN IF NOT EXISTS "stripeCustomerId" TEXT,
  ADD COLUMN IF NOT EXISTS "source" TEXT,
  ADD COLUMN IF NOT EXISTS "sourceFile" TEXT,
  ADD COLUMN IF NOT EXISTS "sourceRow" INTEGER,
  ADD COLUMN IF NOT EXISTS "metadata" JSONB;

CREATE INDEX IF NOT EXISTS "ClientBookingPlan_studioId_nextChargeAt_idx"
  ON "ClientBookingPlan"("studioId", "nextChargeAt");

DO $$ BEGIN
  CREATE TYPE "ClientCreditGrantKind" AS ENUM ('PACK', 'MEMBERSHIP', 'IMPORT', 'MANUAL', 'REFUND', 'LEGACY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ClientCreditGrantStatus" AS ENUM ('ACTIVE', 'USED', 'EXPIRED', 'REFUNDED', 'VOID');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "ClientCreditGrant" (
  "id" TEXT NOT NULL,
  "kind" "ClientCreditGrantKind" NOT NULL,
  "status" "ClientCreditGrantStatus" NOT NULL DEFAULT 'ACTIVE',
  "title" TEXT NOT NULL,
  "totalCredits" INTEGER NOT NULL,
  "remainingCredits" INTEGER NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "amountPaid" DOUBLE PRECISION,
  "currency" TEXT,
  "source" TEXT,
  "sourceFile" TEXT,
  "sourceRow" INTEGER,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "locationId" TEXT,
  "paymentId" TEXT,
  "clientBookingPlanId" TEXT,
  CONSTRAINT "ClientCreditGrant_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ClientCreditGrant_studioId_clientId_status_idx"
  ON "ClientCreditGrant"("studioId", "clientId", "status");
CREATE INDEX IF NOT EXISTS "ClientCreditGrant_studioId_locationId_status_idx"
  ON "ClientCreditGrant"("studioId", "locationId", "status");
CREATE INDEX IF NOT EXISTS "ClientCreditGrant_studioId_expiresAt_idx"
  ON "ClientCreditGrant"("studioId", "expiresAt");
CREATE INDEX IF NOT EXISTS "ClientCreditGrant_clientBookingPlanId_idx"
  ON "ClientCreditGrant"("clientBookingPlanId");
CREATE INDEX IF NOT EXISTS "ClientCreditGrant_paymentId_idx"
  ON "ClientCreditGrant"("paymentId");

ALTER TABLE "ClientCreditLedger"
  ADD COLUMN IF NOT EXISTS "clientCreditGrantId" TEXT;

CREATE INDEX IF NOT EXISTS "ClientCreditLedger_clientCreditGrantId_idx"
  ON "ClientCreditLedger"("clientCreditGrantId");

ALTER TABLE public."ClientCreditGrant" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."ClientCreditGrant" FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditGrant_studioId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditGrant"
      ADD CONSTRAINT "ClientCreditGrant_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditGrant_clientId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditGrant"
      ADD CONSTRAINT "ClientCreditGrant_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditGrant_locationId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditGrant"
      ADD CONSTRAINT "ClientCreditGrant_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditGrant_paymentId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditGrant"
      ADD CONSTRAINT "ClientCreditGrant_paymentId_fkey"
      FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditGrant_clientBookingPlanId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditGrant"
      ADD CONSTRAINT "ClientCreditGrant_clientBookingPlanId_fkey"
      FOREIGN KEY ("clientBookingPlanId") REFERENCES "ClientBookingPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditLedger_clientCreditGrantId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditLedger"
      ADD CONSTRAINT "ClientCreditLedger_clientCreditGrantId_fkey"
      FOREIGN KEY ("clientCreditGrantId") REFERENCES "ClientCreditGrant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
