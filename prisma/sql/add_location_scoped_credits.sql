ALTER TABLE "Studio"
  ADD COLUMN IF NOT EXISTS "locationScopedCreditsEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "ClientBookingPlan"
  ADD COLUMN IF NOT EXISTS "locationId" TEXT;

CREATE INDEX IF NOT EXISTS "ClientBookingPlan_studioId_locationId_idx"
  ON "ClientBookingPlan"("studioId", "locationId");

CREATE TABLE IF NOT EXISTS "ClientLocationCreditBalance" (
  "id" TEXT NOT NULL,
  "credits" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "locationId" TEXT NOT NULL,
  CONSTRAINT "ClientLocationCreditBalance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ClientLocationCreditBalance_clientId_locationId_key"
  ON "ClientLocationCreditBalance"("clientId", "locationId");
CREATE INDEX IF NOT EXISTS "ClientLocationCreditBalance_studioId_locationId_idx"
  ON "ClientLocationCreditBalance"("studioId", "locationId");
CREATE INDEX IF NOT EXISTS "ClientLocationCreditBalance_studioId_clientId_idx"
  ON "ClientLocationCreditBalance"("studioId", "clientId");

CREATE TABLE IF NOT EXISTS "ClientCreditLedger" (
  "id" TEXT NOT NULL,
  "delta" INTEGER NOT NULL,
  "balanceAfter" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "source" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "locationId" TEXT,
  "bookingId" TEXT,
  "paymentId" TEXT,
  "clientBookingPlanId" TEXT,
  CONSTRAINT "ClientCreditLedger_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ClientCreditLedger_studioId_clientId_createdAt_idx"
  ON "ClientCreditLedger"("studioId", "clientId", "createdAt");
CREATE INDEX IF NOT EXISTS "ClientCreditLedger_studioId_locationId_createdAt_idx"
  ON "ClientCreditLedger"("studioId", "locationId", "createdAt");
CREATE INDEX IF NOT EXISTS "ClientCreditLedger_bookingId_idx"
  ON "ClientCreditLedger"("bookingId");
CREATE INDEX IF NOT EXISTS "ClientCreditLedger_paymentId_idx"
  ON "ClientCreditLedger"("paymentId");
CREATE INDEX IF NOT EXISTS "ClientCreditLedger_clientBookingPlanId_idx"
  ON "ClientCreditLedger"("clientBookingPlanId");

ALTER TABLE public."ClientLocationCreditBalance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ClientCreditLedger" ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public."ClientLocationCreditBalance" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."ClientCreditLedger" FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientBookingPlan_locationId_fkey'
  ) THEN
    ALTER TABLE "ClientBookingPlan"
      ADD CONSTRAINT "ClientBookingPlan_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientLocationCreditBalance_studioId_fkey'
  ) THEN
    ALTER TABLE "ClientLocationCreditBalance"
      ADD CONSTRAINT "ClientLocationCreditBalance_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientLocationCreditBalance_clientId_fkey'
  ) THEN
    ALTER TABLE "ClientLocationCreditBalance"
      ADD CONSTRAINT "ClientLocationCreditBalance_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientLocationCreditBalance_locationId_fkey'
  ) THEN
    ALTER TABLE "ClientLocationCreditBalance"
      ADD CONSTRAINT "ClientLocationCreditBalance_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditLedger_studioId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditLedger"
      ADD CONSTRAINT "ClientCreditLedger_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditLedger_clientId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditLedger"
      ADD CONSTRAINT "ClientCreditLedger_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditLedger_locationId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditLedger"
      ADD CONSTRAINT "ClientCreditLedger_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditLedger_bookingId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditLedger"
      ADD CONSTRAINT "ClientCreditLedger_bookingId_fkey"
      FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditLedger_paymentId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditLedger"
      ADD CONSTRAINT "ClientCreditLedger_paymentId_fkey"
      FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientCreditLedger_clientBookingPlanId_fkey'
  ) THEN
    ALTER TABLE "ClientCreditLedger"
      ADD CONSTRAINT "ClientCreditLedger_clientBookingPlanId_fkey"
      FOREIGN KEY ("clientBookingPlanId") REFERENCES "ClientBookingPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
