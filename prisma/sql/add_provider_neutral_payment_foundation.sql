-- Additive only: legacy Stripe columns and tables remain available for
-- historical refunds, disputes, subscriptions and reconciliation.
-- Run this file without an outer transaction: indexes are built concurrently
-- after the additive DDL commits so existing payment tables remain writable.
-- Historical Stripe identifiers deliberately stay in their legacy columns;
-- an online, batched backfill can be run separately if reporting ever needs it.
SET lock_timeout = '5s';
SET statement_timeout = '30min';

BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentProvider') THEN
    CREATE TYPE "PaymentProvider" AS ENUM ('STRIPE', 'RYFT');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentAccountStatus') THEN
    CREATE TYPE "PaymentAccountStatus" AS ENUM ('PENDING', 'ACTION_REQUIRED', 'ACTIVE', 'RESTRICTED', 'DISABLED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentMethodReferenceStatus') THEN
    CREATE TYPE "PaymentMethodReferenceStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'EXPIRED', 'REVOKED', 'DELETED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentOperationType') THEN
    CREATE TYPE "PaymentOperationType" AS ENUM ('CREATE_PAYMENT', 'CONFIRM_PAYMENT', 'CAPTURE_PAYMENT', 'VOID_PAYMENT', 'CHARGE_SAVED_METHOD', 'CREATE_REFUND', 'CREATE_CUSTOMER', 'SYNC_PAYMENT_METHOD', 'CREATE_ACCOUNT', 'CREATE_ACCOUNT_LINK', 'CREATE_PAYOUT');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentOperationStatus') THEN
    CREATE TYPE "PaymentOperationStatus" AS ENUM ('RESERVED', 'IN_PROGRESS', 'REQUIRES_ACTION', 'SUCCEEDED', 'RETRYABLE_FAILED', 'TERMINAL_FAILED', 'CANCELED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentWebhookEventStatus') THEN
    CREATE TYPE "PaymentWebhookEventStatus" AS ENUM ('RECEIVED', 'PROCESSING', 'PROCESSED', 'RETRYABLE_FAILED', 'DEAD_LETTER', 'IGNORED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StoredCredentialUsage') THEN
    CREATE TYPE "StoredCredentialUsage" AS ENUM ('RECURRING', 'UNSCHEDULED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StoredPaymentConsentStatus') THEN
    CREATE TYPE "StoredPaymentConsentStatus" AS ENUM ('ACTIVE', 'REVOKED', 'SUPERSEDED', 'EXPIRED');
  END IF;
END $$;

-- Preserve the live provider for studios that predate the provider-neutral
-- column. The public ADD below reflects the new-schema default for parity, but
-- this guarded bootstrap ensures populated databases do not silently reroute
-- existing studios during rollout.
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'Studio'
      AND column_name = 'paymentProvider'
  ) THEN
    EXECUTE 'ALTER TABLE ' || quote_ident('Studio') ||
      ' ADD COLUMN "paymentProvider" "PaymentProvider"';
    UPDATE "Studio" SET "paymentProvider" = 'STRIPE'::"PaymentProvider";
    EXECUTE 'ALTER TABLE ' || quote_ident('Studio') ||
      ' ALTER COLUMN "paymentProvider" SET NOT NULL';
  END IF;
END $$;

ALTER TABLE "Studio"
  ADD COLUMN IF NOT EXISTS "paymentProvider" "PaymentProvider" NOT NULL DEFAULT 'RYFT',
  ADD COLUMN IF NOT EXISTS "paymentProviderUpdatedAt" TIMESTAMP(3);

-- New studios start on Ryft. Existing values populated above remain unchanged.
ALTER TABLE "Studio"
  ALTER COLUMN "paymentProvider" SET DEFAULT 'RYFT';

ALTER TABLE "ClientBookingPlan"
  ADD COLUMN IF NOT EXISTS "paymentProvider" "PaymentProvider" NOT NULL DEFAULT 'STRIPE',
  ADD COLUMN IF NOT EXISTS "providerAccountScopeId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerCustomerId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerPaymentMethodId" TEXT,
  ADD COLUMN IF NOT EXISTS "initialProviderPaymentId" TEXT;

ALTER TABLE "VaultSubscriber"
  ADD COLUMN IF NOT EXISTS "paymentProvider" "PaymentProvider" NOT NULL DEFAULT 'STRIPE',
  ADD COLUMN IF NOT EXISTS "providerAccountScopeId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerCustomerId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerPaymentMethodId" TEXT,
  ADD COLUMN IF NOT EXISTS "initialProviderPaymentId" TEXT,
  ADD COLUMN IF NOT EXISTS "lastBillingAttemptAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "billingInProgress" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "billingAttemptCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "nextBillingRetryAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "billingFailureMessage" TEXT;

ALTER TABLE "VaultEnrollment"
  ADD COLUMN IF NOT EXISTS "paymentProvider" "PaymentProvider" NOT NULL DEFAULT 'STRIPE',
  ADD COLUMN IF NOT EXISTS "providerAccountScopeId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerCustomerId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerPaymentMethodId" TEXT,
  ADD COLUMN IF NOT EXISTS "initialProviderPaymentId" TEXT,
  ADD COLUMN IF NOT EXISTS "lastBillingAttemptAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "billingInProgress" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "billingAttemptCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "nextBillingRetryAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "billingFailureMessage" TEXT;

ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "provider" "PaymentProvider" NOT NULL DEFAULT 'STRIPE',
  ADD COLUMN IF NOT EXISTS "providerAccountScopeId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerPaymentSessionId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerTransactionId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerCustomerId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerPaymentMethodId" TEXT,
  ADD COLUMN IF NOT EXISTS "checkoutContext" JSONB;

ALTER TABLE "PaymentRefund"
  ADD COLUMN IF NOT EXISTS "provider" "PaymentProvider" NOT NULL DEFAULT 'STRIPE',
  ADD COLUMN IF NOT EXISTS "providerAccountScopeId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerRefundId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerEventId" TEXT;

CREATE TABLE IF NOT EXISTS "PaymentAccount" (
  "id" TEXT NOT NULL,
  "provider" "PaymentProvider" NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "country" TEXT,
  "businessName" TEXT,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "status" "PaymentAccountStatus" NOT NULL DEFAULT 'PENDING',
  "chargesEnabled" BOOLEAN NOT NULL DEFAULT false,
  "payoutsEnabled" BOOLEAN NOT NULL DEFAULT false,
  "detailsSubmitted" BOOLEAN NOT NULL DEFAULT false,
  "onboardingComplete" BOOLEAN NOT NULL DEFAULT false,
  "capabilities" JSONB,
  "metadata" JSONB,
  "disabledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  "locationId" TEXT,
  CONSTRAINT "PaymentAccount_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentAccount_scope_check" CHECK (
    NULLIF(BTRIM("providerAccountId"), '') IS NOT NULL
    AND NULLIF(BTRIM("label"), '') IS NOT NULL
    AND "currency" ~ '^[A-Za-z]{3}$'
  )
);

CREATE TABLE IF NOT EXISTS "PaymentCustomer" (
  "id" TEXT NOT NULL,
  "provider" "PaymentProvider" NOT NULL,
  "accountScopeId" TEXT NOT NULL,
  "providerCustomerId" TEXT NOT NULL,
  "emailSnapshot" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  CONSTRAINT "PaymentCustomer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentCustomer_scope_check" CHECK (
    NULLIF(BTRIM("accountScopeId"), '') IS NOT NULL
    AND NULLIF(BTRIM("providerCustomerId"), '') IS NOT NULL
  )
);

CREATE TABLE IF NOT EXISTS "PaymentMethodReference" (
  "id" TEXT NOT NULL,
  "provider" "PaymentProvider" NOT NULL,
  "accountScopeId" TEXT NOT NULL,
  "providerPaymentMethodId" TEXT NOT NULL,
  "providerCustomerId" TEXT NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'CARD',
  "status" "PaymentMethodReferenceStatus" NOT NULL DEFAULT 'ACTIVE',
  "brand" TEXT,
  "last4" TEXT,
  "expiryMonth" INTEGER,
  "expiryYear" INTEGER,
  "fingerprint" TEXT,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "reusable" BOOLEAN NOT NULL DEFAULT true,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  CONSTRAINT "PaymentMethodReference_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentMethodReference_card_check" CHECK (
    NULLIF(BTRIM("accountScopeId"), '') IS NOT NULL
    AND NULLIF(BTRIM("providerPaymentMethodId"), '') IS NOT NULL
    AND NULLIF(BTRIM("providerCustomerId"), '') IS NOT NULL
    AND ("last4" IS NULL OR "last4" ~ '^[0-9]{4}$')
    AND ("expiryMonth" IS NULL OR "expiryMonth" BETWEEN 1 AND 12)
    AND ("expiryYear" IS NULL OR "expiryYear" >= 2000)
  )
);

CREATE TABLE IF NOT EXISTS "PaymentOperation" (
  "id" TEXT NOT NULL,
  "provider" "PaymentProvider" NOT NULL,
  "accountScopeId" TEXT NOT NULL,
  "operationKey" TEXT NOT NULL,
  "type" "PaymentOperationType" NOT NULL,
  "status" "PaymentOperationStatus" NOT NULL DEFAULT 'RESERVED',
  "requestFingerprint" TEXT NOT NULL,
  "providerResourceId" TEXT,
  "providerRequestId" TEXT,
  "amountMinor" INTEGER,
  "currency" TEXT,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "leaseOwner" TEXT,
  "leaseExpiresAt" TIMESTAMP(3),
  "lastAttemptAt" TIMESTAMP(3),
  "nextRetryAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "lastErrorCode" TEXT,
  "lastErrorMessage" TEXT,
  "requestMetadata" JSONB,
  "responseMetadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  "paymentId" TEXT,
  CONSTRAINT "PaymentOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentOperation_values_check" CHECK (
    NULLIF(BTRIM("accountScopeId"), '') IS NOT NULL
    AND NULLIF(BTRIM("operationKey"), '') IS NOT NULL
    AND LENGTH("operationKey") <= 200
    AND "requestFingerprint" ~ '^[a-f0-9]{64}$'
    AND "attemptCount" >= 0
    AND ("amountMinor" IS NULL OR "amountMinor" >= 0)
    AND ("currency" IS NULL OR "currency" ~ '^[A-Za-z]{3}$')
  )
);

CREATE TABLE IF NOT EXISTS "PaymentWebhookEvent" (
  "id" TEXT NOT NULL,
  "provider" "PaymentProvider" NOT NULL,
  "accountScopeId" TEXT NOT NULL,
  "providerEventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "signature" TEXT,
  "requestId" TEXT,
  "status" "PaymentWebhookEventStatus" NOT NULL DEFAULT 'RECEIVED',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3),
  "leaseOwner" TEXT,
  "leaseExpiresAt" TIMESTAMP(3),
  "providerCreatedAt" TIMESTAMP(3),
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  "lastErrorCode" TEXT,
  "lastErrorMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT,
  CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentWebhookEvent_scope_check" CHECK (
    NULLIF(BTRIM("accountScopeId"), '') IS NOT NULL
    AND NULLIF(BTRIM("providerEventId"), '') IS NOT NULL
    AND NULLIF(BTRIM("eventType"), '') IS NOT NULL
    AND "attemptCount" >= 0
  )
);

CREATE TABLE IF NOT EXISTS "StoredPaymentConsent" (
  "id" TEXT NOT NULL,
  "provider" "PaymentProvider" NOT NULL,
  "accountScopeId" TEXT NOT NULL,
  "providerPaymentMethodId" TEXT NOT NULL,
  "usage" "StoredCredentialUsage" NOT NULL,
  "status" "StoredPaymentConsentStatus" NOT NULL DEFAULT 'ACTIVE',
  "consentVersion" INTEGER NOT NULL DEFAULT 1,
  "consentSource" TEXT NOT NULL,
  "termsUrl" TEXT,
  "termsTextHash" TEXT,
  "initialProviderPaymentId" TEXT NOT NULL,
  "evidence" JSONB,
  "consentedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  CONSTRAINT "StoredPaymentConsent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StoredPaymentConsent_values_check" CHECK (
    NULLIF(BTRIM("accountScopeId"), '') IS NOT NULL
    AND NULLIF(BTRIM("providerPaymentMethodId"), '') IS NOT NULL
    AND NULLIF(BTRIM("initialProviderPaymentId"), '') IS NOT NULL
    AND NULLIF(BTRIM("consentSource"), '') IS NOT NULL
    AND "consentVersion" > 0
    AND (("status" = 'REVOKED' AND "revokedAt" IS NOT NULL) OR "status" <> 'REVOKED')
  )
);

COMMIT;

-- Prisma preserves the _idx/_key suffix when truncating identifiers to the
-- PostgreSQL 63-byte limit. Keep these names exact to avoid schema drift.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "Payment_provider_providerAccountScopeId_providerPaymentSess_key"
  ON "Payment"("provider", "providerAccountScopeId", "providerPaymentSessionId");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentRefund_provider_providerAccountScopeId_providerRefun_key"
  ON "PaymentRefund"("provider", "providerAccountScopeId", "providerRefundId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ClientBookingPlan_paymentProvider_providerAccountScopeId_idx"
  ON "ClientBookingPlan"("paymentProvider", "providerAccountScopeId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "VaultSubscriber_paymentProvider_providerAccountScopeId_idx"
  ON "VaultSubscriber"("paymentProvider", "providerAccountScopeId");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "VaultSubscriber_provider_initialPayment_key"
  ON "VaultSubscriber"("paymentProvider", "providerAccountScopeId", "initialProviderPaymentId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "VaultEnrollment_paymentProvider_subscriptionStatus_nextBill_idx"
  ON "VaultEnrollment"("paymentProvider", "subscriptionStatus", "nextBillingDate");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "VaultEnrollment_paymentProvider_providerAccountScopeId_idx"
  ON "VaultEnrollment"("paymentProvider", "providerAccountScopeId");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentAccount_provider_providerAccountId_key" ON "PaymentAccount"("provider", "providerAccountId");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentAccount_studioId_provider_providerAccountId_key" ON "PaymentAccount"("studioId", "provider", "providerAccountId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentAccount_studioId_provider_isDefault_idx" ON "PaymentAccount"("studioId", "provider", "isDefault");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentAccount_studioId_provider_status_idx" ON "PaymentAccount"("studioId", "provider", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentAccount_studioId_provider_locationId_currency_idx" ON "PaymentAccount"("studioId", "provider", "locationId", "currency");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentCustomer_clientId_provider_accountScopeId_key" ON "PaymentCustomer"("clientId", "provider", "accountScopeId");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentCustomer_provider_accountScopeId_providerCustomerId_key" ON "PaymentCustomer"("provider", "accountScopeId", "providerCustomerId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentCustomer_studioId_provider_accountScopeId_idx" ON "PaymentCustomer"("studioId", "provider", "accountScopeId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentCustomer_provider_providerCustomerId_idx" ON "PaymentCustomer"("provider", "providerCustomerId");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentMethodReference_provider_accountScopeId_providerPaym_key" ON "PaymentMethodReference"("provider", "accountScopeId", "providerPaymentMethodId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentMethodReference_clientId_provider_accountScopeId_sta_idx" ON "PaymentMethodReference"("clientId", "provider", "accountScopeId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentMethodReference_studioId_provider_accountScopeId_idx" ON "PaymentMethodReference"("studioId", "provider", "accountScopeId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentMethodReference_provider_accountScopeId_providerCust_idx" ON "PaymentMethodReference"("provider", "accountScopeId", "providerCustomerId");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_provider_accountScopeId_operationKey_key" ON "PaymentOperation"("provider", "accountScopeId", "operationKey");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_studioId_status_nextRetryAt_idx" ON "PaymentOperation"("studioId", "status", "nextRetryAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_provider_accountScopeId_status_leaseExpire_idx" ON "PaymentOperation"("provider", "accountScopeId", "status", "leaseExpiresAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_paymentId_type_status_idx" ON "PaymentOperation"("paymentId", "type", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_provider_accountScopeId_providerResourceId_idx" ON "PaymentOperation"("provider", "accountScopeId", "providerResourceId");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentWebhookEvent_provider_accountScopeId_providerEventId_key" ON "PaymentWebhookEvent"("provider", "accountScopeId", "providerEventId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentWebhookEvent_status_nextAttemptAt_receivedAt_idx" ON "PaymentWebhookEvent"("status", "nextAttemptAt", "receivedAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentWebhookEvent_provider_accountScopeId_providerCreated_idx" ON "PaymentWebhookEvent"("provider", "accountScopeId", "providerCreatedAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentWebhookEvent_studioId_receivedAt_idx" ON "PaymentWebhookEvent"("studioId", "receivedAt");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentConsent_provider_accountScopeId_providerPaymen_key" ON "StoredPaymentConsent"("provider", "accountScopeId", "providerPaymentMethodId", "usage", "consentVersion");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentConsent_clientId_provider_accountScopeId_statu_idx" ON "StoredPaymentConsent"("clientId", "provider", "accountScopeId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentConsent_studioId_status_expiresAt_idx" ON "StoredPaymentConsent"("studioId", "status", "expiresAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentConsent_provider_accountScopeId_initialProvide_idx" ON "StoredPaymentConsent"("provider", "accountScopeId", "initialProviderPaymentId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentConsent_provider_accountScopeId_providerPaymen_idx" ON "StoredPaymentConsent"("provider", "accountScopeId", "providerPaymentMethodId", "usage", "initialProviderPaymentId", "status");

BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentAccount_studioId_fkey') THEN
    ALTER TABLE "PaymentAccount" ADD CONSTRAINT "PaymentAccount_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentAccount_locationId_fkey') THEN
    ALTER TABLE "PaymentAccount" ADD CONSTRAINT "PaymentAccount_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentCustomer_studioId_fkey') THEN
    ALTER TABLE "PaymentCustomer" ADD CONSTRAINT "PaymentCustomer_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentCustomer_clientId_fkey') THEN
    ALTER TABLE "PaymentCustomer" ADD CONSTRAINT "PaymentCustomer_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentMethodReference_studioId_fkey') THEN
    ALTER TABLE "PaymentMethodReference" ADD CONSTRAINT "PaymentMethodReference_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentMethodReference_clientId_fkey') THEN
    ALTER TABLE "PaymentMethodReference" ADD CONSTRAINT "PaymentMethodReference_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentMethodReference_provider_accountScopeId_providerCus_fkey') THEN
    ALTER TABLE "PaymentMethodReference" ADD CONSTRAINT "PaymentMethodReference_provider_accountScopeId_providerCus_fkey" FOREIGN KEY ("provider", "accountScopeId", "providerCustomerId") REFERENCES "PaymentCustomer"("provider", "accountScopeId", "providerCustomerId") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentOperation_studioId_fkey') THEN
    ALTER TABLE "PaymentOperation" ADD CONSTRAINT "PaymentOperation_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentOperation_paymentId_fkey') THEN
    ALTER TABLE "PaymentOperation" ADD CONSTRAINT "PaymentOperation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentWebhookEvent_studioId_fkey') THEN
    ALTER TABLE "PaymentWebhookEvent" ADD CONSTRAINT "PaymentWebhookEvent_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StoredPaymentConsent_studioId_fkey') THEN
    ALTER TABLE "StoredPaymentConsent" ADD CONSTRAINT "StoredPaymentConsent_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StoredPaymentConsent_clientId_fkey') THEN
    ALTER TABLE "StoredPaymentConsent" ADD CONSTRAINT "StoredPaymentConsent_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StoredPaymentConsent_provider_accountScopeId_providerPayme_fkey') THEN
    ALTER TABLE "StoredPaymentConsent" ADD CONSTRAINT "StoredPaymentConsent_provider_accountScopeId_providerPayme_fkey" FOREIGN KEY ("provider", "accountScopeId", "providerPaymentMethodId") REFERENCES "PaymentMethodReference"("provider", "accountScopeId", "providerPaymentMethodId") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
  END IF;
END $$;

-- NOT VALID avoids a write-blocking validation scan. Validation uses a weaker
-- lock and is fast for a first rollout because these additive tables start empty.
ALTER TABLE "PaymentAccount" VALIDATE CONSTRAINT "PaymentAccount_studioId_fkey";
ALTER TABLE "PaymentAccount" VALIDATE CONSTRAINT "PaymentAccount_locationId_fkey";
ALTER TABLE "PaymentCustomer" VALIDATE CONSTRAINT "PaymentCustomer_studioId_fkey";
ALTER TABLE "PaymentCustomer" VALIDATE CONSTRAINT "PaymentCustomer_clientId_fkey";
ALTER TABLE "PaymentMethodReference" VALIDATE CONSTRAINT "PaymentMethodReference_studioId_fkey";
ALTER TABLE "PaymentMethodReference" VALIDATE CONSTRAINT "PaymentMethodReference_clientId_fkey";
ALTER TABLE "PaymentMethodReference" VALIDATE CONSTRAINT "PaymentMethodReference_provider_accountScopeId_providerCus_fkey";
ALTER TABLE "PaymentOperation" VALIDATE CONSTRAINT "PaymentOperation_studioId_fkey";
ALTER TABLE "PaymentOperation" VALIDATE CONSTRAINT "PaymentOperation_paymentId_fkey";
ALTER TABLE "PaymentWebhookEvent" VALIDATE CONSTRAINT "PaymentWebhookEvent_studioId_fkey";
ALTER TABLE "StoredPaymentConsent" VALIDATE CONSTRAINT "StoredPaymentConsent_studioId_fkey";
ALTER TABLE "StoredPaymentConsent" VALIDATE CONSTRAINT "StoredPaymentConsent_clientId_fkey";
ALTER TABLE "StoredPaymentConsent" VALIDATE CONSTRAINT "StoredPaymentConsent_provider_accountScopeId_providerPayme_fkey";

ALTER TABLE public."PaymentAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentCustomer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentMethodReference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentOperation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentWebhookEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StoredPaymentConsent" ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public."PaymentAccount" FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentCustomer" FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentMethodReference" FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentOperation" FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentWebhookEvent" FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public."StoredPaymentConsent" FROM PUBLIC;

-- Local PostgreSQL does not normally define Supabase's anon/authenticated roles.
-- Revoke them when present without making a portable migration fail when absent.
DO $$
DECLARE
  role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL PRIVILEGES ON TABLE public."PaymentAccount", public."PaymentCustomer", public."PaymentMethodReference", public."PaymentOperation", public."PaymentWebhookEvent", public."StoredPaymentConsent" FROM %I',
        role_name
      );
    END IF;
  END LOOP;
END $$;

COMMIT;

RESET lock_timeout;
RESET statement_timeout;
