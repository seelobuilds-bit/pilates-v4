ALTER TABLE "Studio"
  ADD COLUMN IF NOT EXISTS "multiStripeAccountsEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Studio"
  ADD COLUMN IF NOT EXISTS "multiStripeAccountsAllowed" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Studio"
SET "multiStripeAccountsAllowed" = true
WHERE "multiStripeAccountsEnabled" = true;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StudioStripeAccountStatus') THEN
    CREATE TYPE "StudioStripeAccountStatus" AS ENUM ('PENDING', 'ACTIVE', 'RESTRICTED', 'DISABLED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "StudioStripeAccount" (
  "id" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "stripeAccountId" TEXT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'usd',
  "country" TEXT,
  "businessName" TEXT,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "status" "StudioStripeAccountStatus" NOT NULL DEFAULT 'PENDING',
  "chargesEnabled" BOOLEAN NOT NULL DEFAULT false,
  "payoutsEnabled" BOOLEAN NOT NULL DEFAULT false,
  "detailsSubmitted" BOOLEAN NOT NULL DEFAULT false,
  "onboardingComplete" BOOLEAN NOT NULL DEFAULT false,
  "disabledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "locationId" TEXT,
  CONSTRAINT "StudioStripeAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudioStripeAccount_stripeAccountId_key"
  ON "StudioStripeAccount"("stripeAccountId");
CREATE INDEX IF NOT EXISTS "StudioStripeAccount_studioId_isDefault_idx"
  ON "StudioStripeAccount"("studioId", "isDefault");
CREATE INDEX IF NOT EXISTS "StudioStripeAccount_studioId_locationId_idx"
  ON "StudioStripeAccount"("studioId", "locationId");
CREATE INDEX IF NOT EXISTS "StudioStripeAccount_studioId_currency_idx"
  ON "StudioStripeAccount"("studioId", "currency");
CREATE INDEX IF NOT EXISTS "StudioStripeAccount_studioId_status_idx"
  ON "StudioStripeAccount"("studioId", "status");

CREATE TABLE IF NOT EXISTS "ClientStripeCustomer" (
  "id" TEXT NOT NULL,
  "stripeConnectedAccountId" TEXT NOT NULL,
  "stripeCustomerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  CONSTRAINT "ClientStripeCustomer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ClientStripeCustomer_clientId_stripeConnectedAccountId_key"
  ON "ClientStripeCustomer"("clientId", "stripeConnectedAccountId");
CREATE INDEX IF NOT EXISTS "ClientStripeCustomer_studioId_stripeConnectedAccountId_idx"
  ON "ClientStripeCustomer"("studioId", "stripeConnectedAccountId");
CREATE INDEX IF NOT EXISTS "ClientStripeCustomer_stripeCustomerId_idx"
  ON "ClientStripeCustomer"("stripeCustomerId");

ALTER TABLE public."StudioStripeAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ClientStripeCustomer" ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public."StudioStripeAccount" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."ClientStripeCustomer" FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'StudioStripeAccount_studioId_fkey'
  ) THEN
    ALTER TABLE "StudioStripeAccount"
      ADD CONSTRAINT "StudioStripeAccount_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'StudioStripeAccount_locationId_fkey'
  ) THEN
    ALTER TABLE "StudioStripeAccount"
      ADD CONSTRAINT "StudioStripeAccount_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientStripeCustomer_studioId_fkey'
  ) THEN
    ALTER TABLE "ClientStripeCustomer"
      ADD CONSTRAINT "ClientStripeCustomer_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientStripeCustomer_clientId_fkey'
  ) THEN
    ALTER TABLE "ClientStripeCustomer"
      ADD CONSTRAINT "ClientStripeCustomer_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "stripeConnectedAccountId" TEXT;
CREATE INDEX IF NOT EXISTS "Payment_stripeConnectedAccountId_idx"
  ON "Payment"("stripeConnectedAccountId");

ALTER TABLE "ClientBookingPlan"
  ADD COLUMN IF NOT EXISTS "stripeConnectedAccountId" TEXT;
CREATE INDEX IF NOT EXISTS "ClientBookingPlan_stripeConnectedAccountId_idx"
  ON "ClientBookingPlan"("stripeConnectedAccountId");

ALTER TABLE "VaultSubscriber"
  ADD COLUMN IF NOT EXISTS "stripeConnectedAccountId" TEXT;
CREATE INDEX IF NOT EXISTS "VaultSubscriber_stripeConnectedAccountId_idx"
  ON "VaultSubscriber"("stripeConnectedAccountId");

INSERT INTO "StudioStripeAccount" (
  "id",
  "label",
  "stripeAccountId",
  "currency",
  "country",
  "businessName",
  "isDefault",
  "status",
  "chargesEnabled",
  "payoutsEnabled",
  "detailsSubmitted",
  "onboardingComplete",
  "studioId",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  'Primary account',
  studio."stripeAccountId",
  COALESCE(studio."stripeCurrency", 'usd'),
  studio."country"::text,
  studio."name",
  true,
  CASE
    WHEN studio."stripeChargesEnabled" = true THEN 'ACTIVE'::"StudioStripeAccountStatus"
    ELSE 'PENDING'::"StudioStripeAccountStatus"
  END,
  studio."stripeChargesEnabled",
  studio."stripePayoutsEnabled",
  studio."stripeDetailsSubmitted",
  studio."stripeOnboardingComplete",
  studio."id",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Studio" studio
WHERE studio."stripeAccountId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "StudioStripeAccount" account
    WHERE account."stripeAccountId" = studio."stripeAccountId"
  );

INSERT INTO "ClientStripeCustomer" (
  "id",
  "stripeConnectedAccountId",
  "stripeCustomerId",
  "studioId",
  "clientId",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  studio."stripeAccountId",
  client."stripeCustomerId",
  client."studioId",
  client."id",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Client" client
JOIN "Studio" studio ON studio."id" = client."studioId"
WHERE client."stripeCustomerId" IS NOT NULL
  AND studio."stripeAccountId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "ClientStripeCustomer" customer
    WHERE customer."clientId" = client."id"
      AND customer."stripeConnectedAccountId" = studio."stripeAccountId"
  );
