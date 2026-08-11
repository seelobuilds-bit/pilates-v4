-- Provider-agnostic payment foundation.
--
-- This migration is deliberately additive. It creates no provider accounts,
-- routes, customers, mandates, subscriptions, operations, or webhook events;
-- it does not rewrite historical Stripe rows; and it cannot initiate charges.
-- Existing populated tables receive nullable columns with no provider default.

SET lock_timeout = '3s';

BEGIN;

-- A previous Ryft experiment may have left one or more tables with these
-- names but a different shape. Never merge or default those rows implicitly.
-- Existing compatible tables (for example, an isolated Prisma parity test)
-- may continue; an incompatible/partial legacy footprint aborts before this
-- transaction performs any DDL.
DO $$
DECLARE
  existing_tables TEXT[];
  legacy_operation_rows BIGINT := 0;
  canonical_shape BOOLEAN;
BEGIN
  SELECT COALESCE(array_agg(table_name ORDER BY table_name), ARRAY[]::TEXT[])
    INTO existing_tables
  FROM unnest(ARRAY[
    'PaymentProviderAccount',
    'PaymentProviderCredentialVersion',
    'PaymentProviderAccountCapability',
    'PaymentRoute',
    'ProviderCustomer',
    'ProviderPaymentMethod',
    'StoredPaymentMandate',
    'ProviderBillingAgreement',
    'PaymentOperation',
    'PaymentOperationAttempt',
    'PaymentDispute',
    'ProviderWebhookEndpoint',
    'ProviderWebhookEvent'
  ]) AS expected(table_name)
  WHERE to_regclass(format('public.%I', table_name)) IS NOT NULL;

  IF cardinality(existing_tables) = 0 THEN
    RETURN;
  END IF;

  SELECT NOT EXISTS (
    SELECT 1
    FROM (VALUES
      ('PaymentProviderAccount', 'provider'),
      ('PaymentProviderAccount', 'environment'),
      ('PaymentProviderAccount', 'externalMerchantAccountId'),
      ('PaymentProviderAccount', 'studioId'),
      ('PaymentProviderCredentialVersion', 'credentialRef'),
      ('PaymentProviderCredentialVersion', 'revokedAt'),
      ('PaymentProviderCredentialVersion', 'providerAccountId'),
      ('PaymentProviderAccountCapability', 'capability'),
      ('PaymentProviderAccountCapability', 'providerAccountId'),
      ('PaymentRoute', 'locationScopeKey'),
      ('PaymentRoute', 'currency'),
      ('PaymentRoute', 'purpose'),
      ('PaymentRoute', 'environment'),
      ('PaymentRoute', 'version'),
      ('PaymentRoute', 'providerAccountId'),
      ('ProviderCustomer', 'externalCustomerId'),
      ('ProviderCustomer', 'providerAccountId'),
      ('ProviderCustomer', 'clientId'),
      ('ProviderPaymentMethod', 'externalPaymentMethodId'),
      ('ProviderPaymentMethod', 'providerCustomerId'),
      ('ProviderPaymentMethod', 'deletedAt'),
      ('StoredPaymentMandate', 'usage'),
      ('StoredPaymentMandate', 'consentVersion'),
      ('StoredPaymentMandate', 'termsTextHash'),
      ('StoredPaymentMandate', 'providerPaymentMethodId'),
      ('ProviderBillingAgreement', 'billingMode'),
      ('ProviderBillingAgreement', 'providerAccountId'),
      ('ProviderBillingAgreement', 'providerCustomerId'),
      ('ProviderBillingAgreement', 'clientBookingPlanId'),
      ('ProviderBillingAgreement', 'vaultSubscriberId'),
      ('ProviderBillingAgreement', 'vaultBundleSubscriptionId'),
      ('PaymentOperation', 'id'),
      ('PaymentOperation', 'operationKey'),
      ('PaymentOperation', 'type'),
      ('PaymentOperation', 'status'),
      ('PaymentOperation', 'requestFingerprint'),
      ('PaymentOperation', 'providerResourceId'),
      ('PaymentOperation', 'providerRequestId'),
      ('PaymentOperation', 'idempotencyKey'),
      ('PaymentOperation', 'amountMinor'),
      ('PaymentOperation', 'currency'),
      ('PaymentOperation', 'attemptCount'),
      ('PaymentOperation', 'leaseOwner'),
      ('PaymentOperation', 'leaseExpiresAt'),
      ('PaymentOperation', 'lastAttemptAt'),
      ('PaymentOperation', 'nextRetryAt'),
      ('PaymentOperation', 'completedAt'),
      ('PaymentOperation', 'lastErrorCode'),
      ('PaymentOperation', 'lastErrorMessage'),
      ('PaymentOperation', 'requestMetadata'),
      ('PaymentOperation', 'responseMetadata'),
      ('PaymentOperation', 'createdAt'),
      ('PaymentOperation', 'updatedAt'),
      ('PaymentOperation', 'providerAccountId'),
      ('PaymentOperation', 'credentialVersionId'),
      ('PaymentOperation', 'studioId'),
      ('PaymentOperation', 'paymentId'),
      ('PaymentOperation', 'refundId'),
      ('PaymentOperation', 'providerBillingAgreementId'),
      ('PaymentOperationAttempt', 'attemptNumber'),
      ('PaymentOperationAttempt', 'operationId'),
      ('PaymentDispute', 'id'),
      ('PaymentDispute', 'providerDisputeId'),
      ('PaymentDispute', 'providerPaymentId'),
      ('PaymentDispute', 'status'),
      ('PaymentDispute', 'providerStatus'),
      ('PaymentDispute', 'providerEventType'),
      ('PaymentDispute', 'amountMinor'),
      ('PaymentDispute', 'currency'),
      ('PaymentDispute', 'reason'),
      ('PaymentDispute', 'evidenceDueAt'),
      ('PaymentDispute', 'openedAt'),
      ('PaymentDispute', 'closedAt'),
      ('PaymentDispute', 'lastProviderEventId'),
      ('PaymentDispute', 'lastProviderEventCreatedAt'),
      ('PaymentDispute', 'metadata'),
      ('PaymentDispute', 'createdAt'),
      ('PaymentDispute', 'updatedAt'),
      ('PaymentDispute', 'providerAccountId'),
      ('PaymentDispute', 'studioId'),
      ('PaymentDispute', 'paymentId'),
      ('ProviderWebhookEndpoint', 'signingSecretRef'),
      ('ProviderWebhookEndpoint', 'secretVersion'),
      ('ProviderWebhookEndpoint', 'providerAccountId'),
      ('ProviderWebhookEvent', 'providerEventId'),
      ('ProviderWebhookEvent', 'payload'),
      ('ProviderWebhookEvent', 'endpointId'),
      ('ProviderWebhookEvent', 'providerAccountId'),
      ('ProviderWebhookEvent', 'studioId')
    ) AS required(table_name, column_name)
    WHERE required.table_name = ANY(existing_tables)
      AND NOT EXISTS (
        SELECT 1
        FROM information_schema.columns existing_column
        WHERE existing_column.table_schema = 'public'
          AND existing_column.table_name = required.table_name
          AND existing_column.column_name = required.column_name
      )
  ) INTO canonical_shape;

  IF canonical_shape THEN
    RETURN;
  END IF;

  IF to_regclass('public."PaymentOperation"') IS NOT NULL THEN
    EXECUTE 'SELECT COUNT(*) FROM public."PaymentOperation"'
      INTO legacy_operation_rows;
  END IF;

  RAISE EXCEPTION USING
    ERRCODE = '55000',
    MESSAGE = format(
      'Provider-payment foundation blocked: incompatible pre-existing tables (%s); legacy PaymentOperation rows=%s',
      array_to_string(existing_tables, ', '),
      legacy_operation_rows
    ),
    HINT = 'Run scripts/report-legacy-payment-operations.ts with an explicit read-only target, classify every legacy row, and use a separately approved reconciliation migration. No provider/account default is safe.';
END $$;

-- Existing canonical installations must prove that a business attempt was
-- never written under two provider accounts before the studio-wide invariant
-- can be added. Never choose one financial row automatically.
DO $$
DECLARE
  duplicate_attempts BIGINT := 0;
BEGIN
  IF to_regclass('public."PaymentOperation"') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE $query$
    SELECT COUNT(*)
    FROM (
      SELECT "studioId", "operationKey"
      FROM public."PaymentOperation"
      GROUP BY "studioId", "operationKey"
      HAVING COUNT(*) > 1
    ) duplicate_keys
  $query$ INTO duplicate_attempts;
  IF duplicate_attempts > 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = format(
        'Provider-payment foundation blocked: %s studio-scoped operation keys are duplicated across payment operations',
        duplicate_attempts
      ),
      HINT = 'Reconcile every duplicated business attempt and its provider outcome before adding the studio-wide operation-key invariant.';
  END IF;
END $$;

-- Reporting classifications are additive enum values only. Existing Payment
-- rows retain their current origin; this migration performs no reclassification.
ALTER TYPE "PaymentOrigin" ADD VALUE IF NOT EXISTS 'CREDIT_PURCHASE';
ALTER TYPE "PaymentOrigin" ADD VALUE IF NOT EXISTS 'MEMBERSHIP';
ALTER TYPE "PaymentOrigin" ADD VALUE IF NOT EXISTS 'VAULT';
ALTER TYPE "PaymentOrigin" ADD VALUE IF NOT EXISTS 'MANUAL';

DO $$ BEGIN
  CREATE TYPE "PaymentProvider" AS ENUM (
    'STRIPE', 'RYFT', 'REVOLUT', 'MOLLIE', 'SQUARE',
    'PAYPAL', 'PAYPAL_BRAINTREE', 'CHECKOUT_COM', 'ADYEN', 'WORLDPAY', 'SUMUP'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- PAYPAL is the direct, studio-owned PayPal REST integration. The historical
-- PAYPAL_BRAINTREE value remains readable but is no longer offered for new
-- accounts or routes.
ALTER TYPE "PaymentProvider" ADD VALUE IF NOT EXISTS 'PAYPAL';

DO $$ BEGIN
  CREATE TYPE "PaymentProviderEnvironment" AS ENUM ('SANDBOX', 'LIVE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentProviderAccountOwnership" AS ENUM ('STUDIO_OWNED', 'LEGACY_PLATFORM_MANAGED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentProviderConnectionType" AS ENUM ('OAUTH', 'API_CREDENTIALS', 'LEGACY_CONNECT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentProviderAccountStatus" AS ENUM (
    'DRAFT', 'VERIFYING', 'ACTION_REQUIRED', 'ACTIVE', 'RESTRICTED', 'REVOKED', 'DISABLED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentProviderCredentialStatus" AS ENUM ('ACTIVE', 'ROTATING', 'REVOKED', 'EXPIRED', 'HISTORICAL');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentProviderCapability" AS ENUM (
    'ACCOUNT_CONNECTION', 'ACCOUNT_HEALTH', 'HOSTED_CHECKOUT', 'EMBEDDED_CHECKOUT',
    'NATIVE_CHECKOUT', 'PAYMENTS', 'MANUAL_CAPTURE', 'FULL_REFUNDS', 'PARTIAL_REFUNDS',
    'CUSTOMERS', 'SAVED_PAYMENT_METHODS', 'OFF_SESSION_PAYMENTS', 'PROVIDER_SUBSCRIPTIONS',
    'WEBHOOKS', 'PAYMENT_RECONCILIATION', 'DISPUTES', 'PAYOUT_REPORTING', 'TERMINAL'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentProviderCapabilityStatus" AS ENUM ('AVAILABLE', 'PENDING', 'RESTRICTED', 'UNAVAILABLE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentRoutePurpose" AS ENUM (
    'ON_SESSION', 'SAVED_METHOD_SETUP', 'OFF_SESSION', 'PROVIDER_SUBSCRIPTION', 'CARD_PRESENT'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentRouteStatus" AS ENUM ('DRAFT', 'ACTIVE', 'RETIRED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ProviderReferenceStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'EXPIRED', 'REVOKED', 'DELETED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "StoredPaymentMandateUsage" AS ENUM ('RECURRING', 'UNSCHEDULED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "StoredPaymentMandateStatus" AS ENUM ('PENDING', 'ACTIVE', 'REVOKED', 'SUPERSEDED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ProviderBillingMode" AS ENUM ('CURRENT_SCHEDULED', 'PROVIDER_MANAGED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ProviderBillingAgreementStatus" AS ENUM (
    'PENDING', 'ACTIVE', 'PAUSED', 'SUPERSEDED', 'CANCELED', 'BROKEN'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentOperationType" AS ENUM (
    'CREATE_PAYMENT', 'CONFIRM_PAYMENT', 'CAPTURE_PAYMENT', 'VOID_PAYMENT', 'CANCEL_PAYMENT',
    'CHARGE_SAVED_METHOD', 'CREATE_REFUND', 'RETRIEVE_REFUND', 'CREATE_CUSTOMER',
    'SETUP_PAYMENT_METHOD', 'DELETE_PAYMENT_METHOD', 'CREATE_SUBSCRIPTION',
    'CANCEL_SUBSCRIPTION', 'RECONCILE'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentOperationStatus" AS ENUM (
    'RESERVED', 'IN_PROGRESS', 'REQUIRES_ACTION', 'SUCCEEDED', 'RETRYABLE_FAILED',
    'TERMINAL_FAILED', 'CANCELED', 'OUTCOME_UNKNOWN'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentDisputeStatus" AS ENUM (
    'OPEN', 'NEEDS_RESPONSE', 'UNDER_REVIEW', 'WON', 'LOST', 'CANCELED', 'UNKNOWN'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ProviderWebhookEndpointStatus" AS ENUM ('PENDING', 'ACTIVE', 'ROTATING', 'DISABLED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ProviderWebhookEventStatus" AS ENUM (
    'RECEIVED', 'PROCESSING', 'PROCESSED', 'RETRYABLE_FAILED', 'DEAD_LETTER', 'IGNORED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "PaymentProviderAccount" (
  "id" TEXT NOT NULL,
  "provider" "PaymentProvider" NOT NULL,
  "environment" "PaymentProviderEnvironment" NOT NULL,
  "externalMerchantAccountId" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "ownership" "PaymentProviderAccountOwnership" NOT NULL DEFAULT 'STUDIO_OWNED',
  "connectionType" "PaymentProviderConnectionType" NOT NULL,
  "status" "PaymentProviderAccountStatus" NOT NULL DEFAULT 'DRAFT',
  "acceptsNewPayments" BOOLEAN NOT NULL DEFAULT false,
  "defaultCurrency" TEXT,
  "supportedCurrencies" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "rawCapabilities" JSONB,
  "metadata" JSONB,
  "lastValidatedAt" TIMESTAMP(3),
  "lastHealthAt" TIMESTAMP(3),
  "disabledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "PaymentProviderAccount_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PaymentProviderCredentialVersion" (
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "authScheme" TEXT NOT NULL,
  "credentialRef" TEXT NOT NULL,
  "publicConfig" JSONB,
  "status" "PaymentProviderCredentialStatus" NOT NULL DEFAULT 'ACTIVE',
  "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "lastValidatedAt" TIMESTAMP(3),
  "oauthRefreshLeaseOwner" TEXT,
  "oauthRefreshLeaseExpiresAt" TIMESTAMP(3),
  "oauthRefreshedAt" TIMESTAMP(3),
  "oauthRefreshFailedAt" TIMESTAMP(3),
  "oauthRefreshFailureCode" TEXT,
  "createdByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  CONSTRAINT "PaymentProviderCredentialVersion_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "PaymentProviderCredentialVersion"
  ADD COLUMN IF NOT EXISTS "oauthRefreshLeaseOwner" TEXT,
  ADD COLUMN IF NOT EXISTS "oauthRefreshLeaseExpiresAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "oauthRefreshedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "oauthRefreshFailedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "oauthRefreshFailureCode" TEXT;

CREATE TABLE IF NOT EXISTS "PaymentProviderAccountCapability" (
  "id" TEXT NOT NULL,
  "capability" "PaymentProviderCapability" NOT NULL,
  "status" "PaymentProviderCapabilityStatus" NOT NULL DEFAULT 'PENDING',
  "verifiedAt" TIMESTAMP(3),
  "details" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  CONSTRAINT "PaymentProviderAccountCapability_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PaymentRoute" (
  "id" TEXT NOT NULL,
  "locationScopeKey" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "purpose" "PaymentRoutePurpose" NOT NULL,
  "environment" "PaymentProviderEnvironment" NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "PaymentRouteStatus" NOT NULL DEFAULT 'DRAFT',
  "requiredCapabilities" "PaymentProviderCapability"[] NOT NULL DEFAULT ARRAY[]::"PaymentProviderCapability"[],
  "effectiveFrom" TIMESTAMP(3),
  "effectiveUntil" TIMESTAMP(3),
  "activatedAt" TIMESTAMP(3),
  "activatedByUserId" TEXT,
  "retiredAt" TIMESTAMP(3),
  "retiredByUserId" TEXT,
  "configSnapshot" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  "locationId" TEXT,
  "providerAccountId" TEXT NOT NULL,
  CONSTRAINT "PaymentRoute_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ProviderCustomer" (
  "id" TEXT NOT NULL,
  "externalCustomerId" TEXT NOT NULL,
  "status" "ProviderReferenceStatus" NOT NULL DEFAULT 'ACTIVE',
  "emailSnapshot" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  CONSTRAINT "ProviderCustomer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ProviderPaymentMethod" (
  "id" TEXT NOT NULL,
  "externalPaymentMethodId" TEXT NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'CARD',
  "status" "ProviderReferenceStatus" NOT NULL DEFAULT 'ACTIVE',
  "brand" TEXT,
  "last4" TEXT,
  "expiryMonth" INTEGER,
  "expiryYear" INTEGER,
  "providerFingerprint" TEXT,
  "reusable" BOOLEAN NOT NULL DEFAULT false,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "revokedAt" TIMESTAMP(3),
  "deletedAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  "providerCustomerId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "createdFromPaymentId" TEXT,
  CONSTRAINT "ProviderPaymentMethod_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "StoredPaymentMandate" (
  "id" TEXT NOT NULL,
  "externalMandateId" TEXT,
  "usage" "StoredPaymentMandateUsage" NOT NULL,
  "status" "StoredPaymentMandateStatus" NOT NULL DEFAULT 'PENDING',
  "initialProviderTransactionId" TEXT,
  "schemeReference" TEXT,
  "networkTransactionId" TEXT,
  "consentVersion" INTEGER NOT NULL,
  "consentSource" TEXT NOT NULL,
  "termsUrl" TEXT,
  "termsTextHash" TEXT NOT NULL,
  "evidence" JSONB,
  "consentedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  "providerCustomerId" TEXT NOT NULL,
  "providerPaymentMethodId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "initialPaymentId" TEXT,
  "setupPaymentOperationId" TEXT,
  "supersededById" TEXT,
  CONSTRAINT "StoredPaymentMandate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ProviderBillingAgreement" (
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "billingMode" "ProviderBillingMode" NOT NULL,
  "externalSubscriptionId" TEXT,
  "status" "ProviderBillingAgreementStatus" NOT NULL DEFAULT 'PENDING',
  "effectiveFrom" TIMESTAMP(3),
  "effectiveUntil" TIMESTAMP(3),
  "currentPeriodStart" TIMESTAMP(3),
  "currentPeriodEnd" TIMESTAMP(3),
  "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
  "canceledAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  "providerCustomerId" TEXT NOT NULL,
  "providerPaymentMethodId" TEXT,
  "storedPaymentMandateId" TEXT,
  "studioId" TEXT NOT NULL,
  "clientBookingPlanId" TEXT,
  "vaultSubscriberId" TEXT,
  "vaultBundleSubscriptionId" TEXT,
  CONSTRAINT "ProviderBillingAgreement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PaymentOperation" (
  "id" TEXT NOT NULL,
  "operationKey" TEXT NOT NULL,
  "type" "PaymentOperationType" NOT NULL,
  "status" "PaymentOperationStatus" NOT NULL DEFAULT 'RESERVED',
  "requestFingerprint" TEXT NOT NULL,
  "providerResourceId" TEXT,
  "providerRequestId" TEXT,
  "idempotencyKey" TEXT,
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
  "providerAccountId" TEXT NOT NULL,
  "credentialVersionId" TEXT,
  "studioId" TEXT NOT NULL,
  "paymentId" TEXT,
  "refundId" TEXT,
  "providerBillingAgreementId" TEXT,
  CONSTRAINT "PaymentOperation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PaymentOperationAttempt" (
  "id" TEXT NOT NULL,
  "attemptNumber" INTEGER NOT NULL,
  "status" "PaymentOperationStatus" NOT NULL,
  "providerRequestId" TEXT,
  "providerResourceId" TEXT,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "errorCode" TEXT,
  "errorMessage" TEXT,
  "responseMetadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "operationId" TEXT NOT NULL,
  CONSTRAINT "PaymentOperationAttempt_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PaymentDispute" (
  "id" TEXT NOT NULL,
  "providerDisputeId" TEXT NOT NULL,
  "providerPaymentId" TEXT NOT NULL,
  "status" "PaymentDisputeStatus" NOT NULL DEFAULT 'UNKNOWN',
  "providerStatus" TEXT NOT NULL,
  "providerEventType" TEXT NOT NULL,
  "amountMinor" INTEGER,
  "currency" TEXT,
  "reason" TEXT,
  "evidenceDueAt" TIMESTAMP(3),
  "openedAt" TIMESTAMP(3) NOT NULL,
  "closedAt" TIMESTAMP(3),
  "lastProviderEventId" TEXT NOT NULL,
  "lastProviderEventCreatedAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  CONSTRAINT "PaymentDispute_pkey" PRIMARY KEY ("id")
);

-- Earlier provider-foundation revisions may already have created the mandate
-- table. Keep this rollout additive for those databases as well as fresh ones.
ALTER TABLE "StoredPaymentMandate"
  ADD COLUMN IF NOT EXISTS "setupPaymentOperationId" TEXT;

CREATE TABLE IF NOT EXISTS "ProviderWebhookEndpoint" (
  "id" TEXT NOT NULL,
  "externalEndpointId" TEXT,
  "signingSecretRef" TEXT NOT NULL,
  "secretVersion" INTEGER NOT NULL DEFAULT 1,
  "status" "ProviderWebhookEndpointStatus" NOT NULL DEFAULT 'PENDING',
  "subscribedEvents" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "lastVerifiedAt" TIMESTAMP(3),
  "disabledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  CONSTRAINT "ProviderWebhookEndpoint_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ProviderWebhookEvent" (
  "id" TEXT NOT NULL,
  "providerEventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "requestId" TEXT,
  "status" "ProviderWebhookEventStatus" NOT NULL DEFAULT 'RECEIVED',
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
  "endpointId" TEXT NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "ProviderWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- Existing payment and billing tables are populated. Every new column remains
-- nullable and has no provider default so legacy records retain unknown origin.
ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "amountMinor" INTEGER,
  ADD COLUMN IF NOT EXISTS "provider" "PaymentProvider",
  ADD COLUMN IF NOT EXISTS "providerSessionId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerTransactionId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerChargeId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerAccountId" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentRouteId" TEXT,
  ADD COLUMN IF NOT EXISTS "locationId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerCustomerRefId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerPaymentMethodRefId" TEXT,
  ADD COLUMN IF NOT EXISTS "settledAt" TIMESTAMP(3);

-- Capture the first real transition into successful cash evidence regardless
-- of which legacy or provider-neutral code path performs the status update.
-- Direct historical imports that are inserted as already-successful retain a
-- NULL value and therefore use the explicitly-labelled createdAt fallback.
CREATE OR REPLACE FUNCTION public."setPaymentSettledAtOnSuccess"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."settledAt" IS NULL
     AND NEW."status" IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED')
     AND OLD."status" NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED') THEN
    NEW."settledAt" := CURRENT_TIMESTAMP;
  END IF;
  RETURN NEW;
END;
$$;

DO $$ BEGIN
  CREATE TRIGGER "Payment_settledAt_on_success"
  BEFORE UPDATE OF "status" ON "Payment"
  FOR EACH ROW
  EXECUTE FUNCTION public."setPaymentSettledAtOnSuccess"();
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "PaymentRefund"
  ADD COLUMN IF NOT EXISTS "provider" "PaymentProvider",
  ADD COLUMN IF NOT EXISTS "providerRefundId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerIdempotencyKey" TEXT,
  ADD COLUMN IF NOT EXISTS "lastProviderEventId" TEXT,
  ADD COLUMN IF NOT EXISTS "lastProviderEventCreatedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "providerAccountId" TEXT;

ALTER TABLE "MembershipBillingAttempt"
  ADD COLUMN IF NOT EXISTS "paymentOperationId" TEXT,
  ADD COLUMN IF NOT EXISTS "providerBillingAgreementId" TEXT;

-- These compatibility columns pre-date the provider-neutral ledger. New
-- provider-owned plans, Vault subscriptions, and refunds deliberately use a
-- third marker so legacy Stripe workers can never claim their billing
-- authority. Widen the old checks before any provider-neutral settlement can
-- write those rows. Existing PRIMARY/BACKUP rows remain valid.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ClientBookingPlan_stripeProcessor_check'
      AND conrelid = '"ClientBookingPlan"'::regclass
      AND pg_get_constraintdef(oid) LIKE '%PROVIDER_NEUTRAL%'
  ) THEN
    ALTER TABLE "ClientBookingPlan"
      DROP CONSTRAINT IF EXISTS "ClientBookingPlan_stripeProcessor_check";
    ALTER TABLE "ClientBookingPlan"
      ADD CONSTRAINT "ClientBookingPlan_stripeProcessor_check"
      CHECK ("stripeProcessor" IN ('PRIMARY', 'BACKUP', 'PROVIDER_NEUTRAL')) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'VaultSubscriber_stripeProcessor_check'
      AND conrelid = '"VaultSubscriber"'::regclass
      AND pg_get_constraintdef(oid) LIKE '%PROVIDER_NEUTRAL%'
  ) THEN
    ALTER TABLE "VaultSubscriber"
      DROP CONSTRAINT IF EXISTS "VaultSubscriber_stripeProcessor_check";
    ALTER TABLE "VaultSubscriber"
      ADD CONSTRAINT "VaultSubscriber_stripeProcessor_check"
      CHECK ("stripeProcessor" IN ('PRIMARY', 'BACKUP', 'PROVIDER_NEUTRAL')) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_stripeProcessor_check'
      AND conrelid = '"PaymentRefund"'::regclass
      AND pg_get_constraintdef(oid) LIKE '%PROVIDER_NEUTRAL%'
  ) THEN
    ALTER TABLE "PaymentRefund"
      DROP CONSTRAINT IF EXISTS "PaymentRefund_stripeProcessor_check";
    ALTER TABLE "PaymentRefund"
      ADD CONSTRAINT "PaymentRefund_stripeProcessor_check"
      CHECK ("stripeProcessor" IN ('PRIMARY', 'BACKUP', 'PROVIDER_NEUTRAL')) NOT VALID;
  END IF;

  -- The original refund-ledger lifecycle check predates provider-neutral
  -- refunds and requires stripeRefundId for every successful refund. A
  -- provider-owned Stripe account (like every other provider) records the
  -- authoritative reference in providerRefundId instead. Widen the lifecycle
  -- check without weakening the terminal-state requirements.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_lifecycle_check'
      AND conrelid = '"PaymentRefund"'::regclass
      AND pg_get_constraintdef(oid) LIKE '%providerRefundId%'
  ) THEN
    ALTER TABLE "PaymentRefund"
      DROP CONSTRAINT IF EXISTS "PaymentRefund_lifecycle_check";
    ALTER TABLE "PaymentRefund"
      ADD CONSTRAINT "PaymentRefund_lifecycle_check"
      CHECK (
        (
          "status" = 'REQUESTING'
          AND "source" <> 'LEGACY_BASELINE'
          AND "completedAt" IS NULL
        )
        OR
        (
          "status" IN ('PENDING', 'REQUIRES_ACTION')
          AND "source" <> 'LEGACY_BASELINE'
          AND (
            ("providerAccountId" IS NULL AND NULLIF(BTRIM("stripeRefundId"), '') IS NOT NULL)
            OR
            ("providerAccountId" IS NOT NULL AND NULLIF(BTRIM("providerRefundId"), '') IS NOT NULL)
          )
          AND "completedAt" IS NULL
        )
        OR
        (
          "status" = 'SUCCEEDED'
          AND "source" <> 'LEGACY_BASELINE'
          AND (
            ("providerAccountId" IS NULL AND NULLIF(BTRIM("stripeRefundId"), '') IS NOT NULL)
            OR
            ("providerAccountId" IS NOT NULL AND NULLIF(BTRIM("providerRefundId"), '') IS NOT NULL)
          )
          AND "completedAt" IS NOT NULL
        )
        OR
        (
          "status" = 'SUCCEEDED'
          AND "source" = 'LEGACY_BASELINE'
          AND "stripeRefundId" IS NULL
          AND "providerRefundId" IS NULL
          AND "attemptNumber" = 1
          AND "completedAt" IS NOT NULL
        )
        OR
        (
          "status" = 'FAILED'
          AND "source" <> 'LEGACY_BASELINE'
          AND NULLIF(BTRIM("failureReason"), '') IS NOT NULL
          AND "completedAt" IS NOT NULL
        )
        OR
        (
          "status" = 'CANCELED'
          AND "source" <> 'LEGACY_BASELINE'
          AND (
            ("providerAccountId" IS NULL AND NULLIF(BTRIM("stripeRefundId"), '') IS NOT NULL)
            OR
            ("providerAccountId" IS NOT NULL AND NULLIF(BTRIM("providerRefundId"), '') IS NOT NULL)
          )
          AND "completedAt" IS NOT NULL
        )
      ) NOT VALID;
  END IF;
END $$;

-- Data-shape checks. They are added NOT VALID first so the lock window is
-- predictable, then validated in a separate phase below.
DO $$ BEGIN
  ALTER TABLE "PaymentProviderAccount" ADD CONSTRAINT "PaymentProviderAccount_identity_check"
    CHECK (
      NULLIF(BTRIM("externalMerchantAccountId"), '') IS NOT NULL
      AND NULLIF(BTRIM("label"), '') IS NOT NULL
      AND ("defaultCurrency" IS NULL OR "defaultCurrency" ~ '^[a-z]{3}$')
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentProviderAccount" ADD CONSTRAINT "PaymentProviderAccount_disabledAt_check"
    CHECK (
      ("status" IN ('REVOKED', 'DISABLED') AND "disabledAt" IS NOT NULL)
      OR ("status" NOT IN ('REVOKED', 'DISABLED') AND "disabledAt" IS NULL)
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentProviderCredentialVersion" ADD CONSTRAINT "PaymentProviderCredentialVersion_shape_check"
    CHECK (
      "version" > 0
      AND NULLIF(BTRIM("authScheme"), '') IS NOT NULL
      AND NULLIF(BTRIM("credentialRef"), '') IS NOT NULL
      AND ("expiresAt" IS NULL OR "expiresAt" > "validFrom")
      AND (
        ("status" = 'REVOKED' AND "revokedAt" IS NOT NULL)
        OR ("status" <> 'REVOKED' AND "revokedAt" IS NULL)
      )
      AND (("oauthRefreshLeaseOwner" IS NULL) = ("oauthRefreshLeaseExpiresAt" IS NULL))
      AND ("oauthRefreshFailureCode" IS NULL OR NULLIF(BTRIM("oauthRefreshFailureCode"), '') IS NOT NULL)
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentProviderCredentialVersion" ADD CONSTRAINT "PaymentProviderCredentialVersion_oauth_refresh_check"
    CHECK (
      (("oauthRefreshLeaseOwner" IS NULL) = ("oauthRefreshLeaseExpiresAt" IS NULL))
      AND ("oauthRefreshFailureCode" IS NULL OR NULLIF(BTRIM("oauthRefreshFailureCode"), '') IS NOT NULL)
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentRoute" ADD CONSTRAINT "PaymentRoute_scope_check"
    CHECK (
      "version" > 0
      AND "currency" ~ '^[a-z]{3}$'
      AND (
        ("locationId" IS NULL AND "locationScopeKey" = 'STUDIO_DEFAULT')
        OR (
          "locationId" IS NOT NULL
          AND "locationScopeKey" = 'location:' || "locationId"
        )
      )
      AND ("effectiveUntil" IS NULL OR "effectiveFrom" IS NULL OR "effectiveUntil" > "effectiveFrom")
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderCustomer" ADD CONSTRAINT "ProviderCustomer_external_id_check"
    CHECK (NULLIF(BTRIM("externalCustomerId"), '') IS NOT NULL) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderPaymentMethod" ADD CONSTRAINT "ProviderPaymentMethod_shape_check"
    CHECK (
      NULLIF(BTRIM("externalPaymentMethodId"), '') IS NOT NULL
      AND NULLIF(BTRIM("type"), '') IS NOT NULL
      AND ("expiryMonth" IS NULL OR "expiryMonth" BETWEEN 1 AND 12)
      AND ("expiryYear" IS NULL OR "expiryYear" >= 2000)
      AND ("status" <> 'REVOKED' OR "revokedAt" IS NOT NULL)
      AND ("revokedAt" IS NULL OR "status" IN ('REVOKED', 'DELETED'))
      AND ("status" <> 'DELETED' OR "deletedAt" IS NOT NULL)
      AND ("deletedAt" IS NULL OR "status" = 'DELETED')
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Replace the v1 definition explicitly: an already-created table may carry a
-- stricter pre-setup proof check under this same constraint name.
ALTER TABLE "StoredPaymentMandate"
  DROP CONSTRAINT IF EXISTS "StoredPaymentMandate_consent_check";

DO $$ BEGIN
  ALTER TABLE "StoredPaymentMandate" ADD CONSTRAINT "StoredPaymentMandate_consent_check"
    CHECK (
      "consentVersion" > 0
      AND NULLIF(BTRIM("consentSource"), '') IS NOT NULL
      AND "termsTextHash" ~ '^[a-f0-9]{64}$'
      AND ("status" = 'REVOKED') = ("revokedAt" IS NOT NULL)
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StoredPaymentMandate" ADD CONSTRAINT "StoredPaymentMandate_authority_origin_check"
    CHECK (
      ("initialPaymentId" IS NULL) = ("initialProviderTransactionId" IS NULL)
      AND (
        "status" <> 'ACTIVE'
        OR num_nonnulls("initialPaymentId", "setupPaymentOperationId") = 1
      )
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderBillingAgreement" ADD CONSTRAINT "ProviderBillingAgreement_one_parent_check"
    CHECK (num_nonnulls("clientBookingPlanId", "vaultSubscriberId", "vaultBundleSubscriptionId") = 1) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderBillingAgreement" ADD CONSTRAINT "ProviderBillingAgreement_shape_check"
    CHECK (
      "version" > 0
      AND ("effectiveUntil" IS NULL OR "effectiveFrom" IS NULL OR "effectiveUntil" > "effectiveFrom")
      AND ("currentPeriodEnd" IS NULL OR "currentPeriodStart" IS NULL OR "currentPeriodEnd" > "currentPeriodStart")
      AND (
        "billingMode" <> 'PROVIDER_MANAGED'
        OR "status" <> 'ACTIVE'
        OR NULLIF(BTRIM("externalSubscriptionId"), '') IS NOT NULL
      )
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentOperation" ADD CONSTRAINT "PaymentOperation_request_check"
    CHECK (
      NULLIF(BTRIM("operationKey"), '') IS NOT NULL
      AND length("operationKey") <= 200
      AND "requestFingerprint" ~ '^[a-f0-9]{64}$'
      AND "attemptCount" >= 0
      AND ("amountMinor" IS NULL OR "amountMinor" >= 0)
      AND ("currency" IS NULL OR "currency" ~ '^[a-z]{3}$')
      AND (("leaseOwner" IS NULL) = ("leaseExpiresAt" IS NULL))
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentOperationAttempt" ADD CONSTRAINT "PaymentOperationAttempt_attemptNumber_check"
    CHECK ("attemptNumber" > 0) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentDispute" ADD CONSTRAINT "PaymentDispute_shape_check"
    CHECK (
      NULLIF(BTRIM("providerDisputeId"), '') IS NOT NULL
      AND NULLIF(BTRIM("providerPaymentId"), '') IS NOT NULL
      AND NULLIF(BTRIM("providerStatus"), '') IS NOT NULL
      AND NULLIF(BTRIM("providerEventType"), '') IS NOT NULL
      AND NULLIF(BTRIM("lastProviderEventId"), '') IS NOT NULL
      AND (("amountMinor" IS NULL) = ("currency" IS NULL))
      AND ("amountMinor" IS NULL OR "amountMinor" > 0)
      AND ("currency" IS NULL OR "currency" ~ '^[a-z]{3}$')
      AND (
        ("status" IN ('WON', 'LOST', 'CANCELED') AND "closedAt" IS NOT NULL)
        OR (
          "status" NOT IN ('WON', 'LOST', 'CANCELED')
          AND "closedAt" IS NULL
        )
      )
      AND ("closedAt" IS NULL OR "closedAt" >= "openedAt")
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderWebhookEndpoint" ADD CONSTRAINT "ProviderWebhookEndpoint_shape_check"
    CHECK (
      NULLIF(BTRIM("signingSecretRef"), '') IS NOT NULL
      AND "secretVersion" > 0
      AND ("status" = 'DISABLED') = ("disabledAt" IS NOT NULL)
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderWebhookEvent" ADD CONSTRAINT "ProviderWebhookEvent_shape_check"
    CHECK (
      NULLIF(BTRIM("providerEventId"), '') IS NOT NULL
      AND NULLIF(BTRIM("eventType"), '') IS NOT NULL
      AND "attemptCount" >= 0
      AND (("leaseOwner" IS NULL) = ("leaseExpiresAt" IS NULL))
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amountMinor_check"
    CHECK ("amountMinor" IS NULL OR "amountMinor" >= 0) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Payment" ADD CONSTRAINT "Payment_provider_currency_check"
    CHECK ("amountMinor" IS NULL OR "currency" ~ '^[a-z]{3}$') NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_provider_money_check"
    CHECK ("amountMinor" > 0 AND "currency" ~ '^[a-z]{3}$') NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- All relationships are restrictive: financial, credential, mandate, and
-- webhook history must be deactivated/soft-deleted, never cascaded away.
DO $$ BEGIN
  ALTER TABLE "PaymentProviderAccount" ADD CONSTRAINT "PaymentProviderAccount_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentProviderCredentialVersion" ADD CONSTRAINT "PaymentProviderCredentialVersion_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentProviderAccountCapability" ADD CONSTRAINT "PaymentProviderAccountCapability_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentRoute" ADD CONSTRAINT "PaymentRoute_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentRoute" ADD CONSTRAINT "PaymentRoute_locationId_fkey"
    FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentRoute" ADD CONSTRAINT "PaymentRoute_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderCustomer" ADD CONSTRAINT "ProviderCustomer_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderCustomer" ADD CONSTRAINT "ProviderCustomer_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderCustomer" ADD CONSTRAINT "ProviderCustomer_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderPaymentMethod" ADD CONSTRAINT "ProviderPaymentMethod_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderPaymentMethod" ADD CONSTRAINT "ProviderPaymentMethod_providerCustomerId_fkey"
    FOREIGN KEY ("providerCustomerId") REFERENCES "ProviderCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderPaymentMethod" ADD CONSTRAINT "ProviderPaymentMethod_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderPaymentMethod" ADD CONSTRAINT "ProviderPaymentMethod_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderPaymentMethod" ADD CONSTRAINT "ProviderPaymentMethod_createdFromPaymentId_fkey"
    FOREIGN KEY ("createdFromPaymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StoredPaymentMandate" ADD CONSTRAINT "StoredPaymentMandate_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StoredPaymentMandate" ADD CONSTRAINT "StoredPaymentMandate_providerCustomerId_fkey"
    FOREIGN KEY ("providerCustomerId") REFERENCES "ProviderCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StoredPaymentMandate" ADD CONSTRAINT "StoredPaymentMandate_providerPaymentMethodId_fkey"
    FOREIGN KEY ("providerPaymentMethodId") REFERENCES "ProviderPaymentMethod"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StoredPaymentMandate" ADD CONSTRAINT "StoredPaymentMandate_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StoredPaymentMandate" ADD CONSTRAINT "StoredPaymentMandate_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StoredPaymentMandate" ADD CONSTRAINT "StoredPaymentMandate_initialPaymentId_fkey"
    FOREIGN KEY ("initialPaymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StoredPaymentMandate" ADD CONSTRAINT "StoredPaymentMandate_setupPaymentOperationId_fkey"
    FOREIGN KEY ("setupPaymentOperationId") REFERENCES "PaymentOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StoredPaymentMandate" ADD CONSTRAINT "StoredPaymentMandate_supersededById_fkey"
    FOREIGN KEY ("supersededById") REFERENCES "StoredPaymentMandate"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderBillingAgreement" ADD CONSTRAINT "ProviderBillingAgreement_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderBillingAgreement" ADD CONSTRAINT "ProviderBillingAgreement_providerCustomerId_fkey"
    FOREIGN KEY ("providerCustomerId") REFERENCES "ProviderCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderBillingAgreement" ADD CONSTRAINT "ProviderBillingAgreement_providerPaymentMethodId_fkey"
    FOREIGN KEY ("providerPaymentMethodId") REFERENCES "ProviderPaymentMethod"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderBillingAgreement" ADD CONSTRAINT "ProviderBillingAgreement_storedPaymentMandateId_fkey"
    FOREIGN KEY ("storedPaymentMandateId") REFERENCES "StoredPaymentMandate"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderBillingAgreement" ADD CONSTRAINT "ProviderBillingAgreement_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderBillingAgreement" ADD CONSTRAINT "ProviderBillingAgreement_clientBookingPlanId_fkey"
    FOREIGN KEY ("clientBookingPlanId") REFERENCES "ClientBookingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderBillingAgreement" ADD CONSTRAINT "ProviderBillingAgreement_vaultSubscriberId_fkey"
    FOREIGN KEY ("vaultSubscriberId") REFERENCES "VaultSubscriber"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderBillingAgreement" ADD CONSTRAINT "ProviderBillingAgreement_vaultBundleSubscriptionId_fkey"
    FOREIGN KEY ("vaultBundleSubscriptionId") REFERENCES "VaultBundleSubscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentOperation" ADD CONSTRAINT "PaymentOperation_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentOperation" ADD CONSTRAINT "PaymentOperation_credentialVersionId_fkey"
    FOREIGN KEY ("credentialVersionId") REFERENCES "PaymentProviderCredentialVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentOperation" ADD CONSTRAINT "PaymentOperation_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentOperation" ADD CONSTRAINT "PaymentOperation_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentOperation" ADD CONSTRAINT "PaymentOperation_refundId_fkey"
    FOREIGN KEY ("refundId") REFERENCES "PaymentRefund"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentOperation" ADD CONSTRAINT "PaymentOperation_providerBillingAgreementId_fkey"
    FOREIGN KEY ("providerBillingAgreementId") REFERENCES "ProviderBillingAgreement"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentOperationAttempt" ADD CONSTRAINT "PaymentOperationAttempt_operationId_fkey"
    FOREIGN KEY ("operationId") REFERENCES "PaymentOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentDispute" ADD CONSTRAINT "PaymentDispute_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentDispute" ADD CONSTRAINT "PaymentDispute_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentDispute" ADD CONSTRAINT "PaymentDispute_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderWebhookEndpoint" ADD CONSTRAINT "ProviderWebhookEndpoint_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderWebhookEvent" ADD CONSTRAINT "ProviderWebhookEvent_endpointId_fkey"
    FOREIGN KEY ("endpointId") REFERENCES "ProviderWebhookEndpoint"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderWebhookEvent" ADD CONSTRAINT "ProviderWebhookEvent_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ProviderWebhookEvent" ADD CONSTRAINT "ProviderWebhookEvent_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Payment" ADD CONSTRAINT "Payment_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Payment" ADD CONSTRAINT "Payment_paymentRouteId_fkey"
    FOREIGN KEY ("paymentRouteId") REFERENCES "PaymentRoute"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Payment" ADD CONSTRAINT "Payment_locationId_fkey"
    FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Payment" ADD CONSTRAINT "Payment_providerCustomerRefId_fkey"
    FOREIGN KEY ("providerCustomerRefId") REFERENCES "ProviderCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Payment" ADD CONSTRAINT "Payment_providerPaymentMethodRefId_fkey"
    FOREIGN KEY ("providerPaymentMethodRefId") REFERENCES "ProviderPaymentMethod"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_providerAccountId_fkey"
    FOREIGN KEY ("providerAccountId") REFERENCES "PaymentProviderAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "MembershipBillingAttempt" ADD CONSTRAINT "MembershipBillingAttempt_paymentOperationId_fkey"
    FOREIGN KEY ("paymentOperationId") REFERENCES "PaymentOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "MembershipBillingAttempt" ADD CONSTRAINT "MembershipBillingAttempt_providerBillingAgreementId_fkey"
    FOREIGN KEY ("providerBillingAgreementId") REFERENCES "ProviderBillingAgreement"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMIT;

-- Index creation stays outside a transaction so live payment tables are not
-- blocked by ordinary index builds. The two partial-index groups are the
-- database-level guards against ambiguous active routing and double billing.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentProviderAccount_provider_environment_externalMerchan_key"
  ON "PaymentProviderAccount"("provider", "environment", "externalMerchantAccountId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentProviderAccount_studioId_status_idx"
  ON "PaymentProviderAccount"("studioId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentProviderAccount_studioId_provider_environment_idx"
  ON "PaymentProviderAccount"("studioId", "provider", "environment");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentProviderAccount_studioId_acceptsNewPayments_idx"
  ON "PaymentProviderAccount"("studioId", "acceptsNewPayments");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentProviderCredentialVersion_credentialRef_key"
  ON "PaymentProviderCredentialVersion"("credentialRef");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentProviderCredentialVersion_providerAccountId_version_key"
  ON "PaymentProviderCredentialVersion"("providerAccountId", "version");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentProviderCredentialVersion_providerAccountId_status_idx"
  ON "PaymentProviderCredentialVersion"("providerAccountId", "status");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentProviderAccountCapability_providerAccountId_capabili_key"
  ON "PaymentProviderAccountCapability"("providerAccountId", "capability");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentProviderAccountCapability_providerAccountId_status_idx"
  ON "PaymentProviderAccountCapability"("providerAccountId", "status");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentRoute_studioId_environment_locationScopeKey_currency_key"
  ON "PaymentRoute"("studioId", "environment", "locationScopeKey", "currency", "purpose", "version");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentRoute_one_active_exact_scope_key"
  ON "PaymentRoute"("studioId", "environment", "locationScopeKey", "currency", "purpose")
  WHERE "status" = 'ACTIVE';
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentRoute_studioId_environment_locationScopeKey_currency_idx"
  ON "PaymentRoute"("studioId", "environment", "locationScopeKey", "currency", "purpose", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentRoute_providerAccountId_status_idx"
  ON "PaymentRoute"("providerAccountId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentRoute_locationId_status_idx"
  ON "PaymentRoute"("locationId", "status");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ProviderCustomer_providerAccountId_clientId_key"
  ON "ProviderCustomer"("providerAccountId", "clientId");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ProviderCustomer_providerAccountId_externalCustomerId_key"
  ON "ProviderCustomer"("providerAccountId", "externalCustomerId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderCustomer_studioId_clientId_status_idx"
  ON "ProviderCustomer"("studioId", "clientId", "status");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ProviderPaymentMethod_providerAccountId_externalPaymentMeth_key"
  ON "ProviderPaymentMethod"("providerAccountId", "externalPaymentMethodId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderPaymentMethod_clientId_providerAccountId_status_idx"
  ON "ProviderPaymentMethod"("clientId", "providerAccountId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderPaymentMethod_studioId_providerAccountId_idx"
  ON "ProviderPaymentMethod"("studioId", "providerAccountId");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentMandate_supersededById_key"
  ON "StoredPaymentMandate"("supersededById");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentMandate_setupPaymentOperationId_key"
  ON "StoredPaymentMandate"("setupPaymentOperationId");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentMandate_providerAccountId_providerPaymentMetho_key"
  ON "StoredPaymentMandate"("providerAccountId", "providerPaymentMethodId", "usage", "consentVersion");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentMandate_clientId_providerAccountId_status_idx"
  ON "StoredPaymentMandate"("clientId", "providerAccountId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentMandate_studioId_status_expiresAt_idx"
  ON "StoredPaymentMandate"("studioId", "status", "expiresAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StoredPaymentMandate_initialPaymentId_idx"
  ON "StoredPaymentMandate"("initialPaymentId");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ProviderBillingAgreement_providerAccountId_externalSubscrip_key"
  ON "ProviderBillingAgreement"("providerAccountId", "externalSubscriptionId");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ProviderBillingAgreement_clientBookingPlan_one_active_key"
  ON "ProviderBillingAgreement"("clientBookingPlanId")
  WHERE "status" = 'ACTIVE' AND "clientBookingPlanId" IS NOT NULL;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ProviderBillingAgreement_vaultSubscriber_one_active_key"
  ON "ProviderBillingAgreement"("vaultSubscriberId")
  WHERE "status" = 'ACTIVE' AND "vaultSubscriberId" IS NOT NULL;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ProviderBillingAgreement_vaultBundleSubscription_one_active_key"
  ON "ProviderBillingAgreement"("vaultBundleSubscriptionId")
  WHERE "status" = 'ACTIVE' AND "vaultBundleSubscriptionId" IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderBillingAgreement_clientBookingPlanId_status_idx"
  ON "ProviderBillingAgreement"("clientBookingPlanId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderBillingAgreement_vaultSubscriberId_status_idx"
  ON "ProviderBillingAgreement"("vaultSubscriberId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderBillingAgreement_vaultBundleSubscriptionId_status_idx"
  ON "ProviderBillingAgreement"("vaultBundleSubscriptionId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderBillingAgreement_providerAccountId_status_idx"
  ON "ProviderBillingAgreement"("providerAccountId", "status");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_providerAccountId_operationKey_key"
  ON "PaymentOperation"("providerAccountId", "operationKey");
-- A business attempt is studio-scoped, not route-scoped. Without this guard a
-- stale browser retry after a route switch could create a second provider
-- write against the new merchant account.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_studioId_operationKey_key"
  ON "PaymentOperation"("studioId", "operationKey");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_studioId_status_nextRetryAt_idx"
  ON "PaymentOperation"("studioId", "status", "nextRetryAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_providerAccountId_status_leaseExpiresAt_idx"
  ON "PaymentOperation"("providerAccountId", "status", "leaseExpiresAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_paymentId_type_status_idx"
  ON "PaymentOperation"("paymentId", "type", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_refundId_type_status_idx"
  ON "PaymentOperation"("refundId", "type", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperation_providerResourceId_idx"
  ON "PaymentOperation"("providerResourceId");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperationAttempt_operationId_attemptNumber_key"
  ON "PaymentOperationAttempt"("operationId", "attemptNumber");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentOperationAttempt_operationId_status_idx"
  ON "PaymentOperationAttempt"("operationId", "status");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentDispute_providerAccountId_providerDisputeId_key"
  ON "PaymentDispute"("providerAccountId", "providerDisputeId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentDispute_providerAccountId_status_updatedAt_idx"
  ON "PaymentDispute"("providerAccountId", "status", "updatedAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentDispute_studioId_status_createdAt_idx"
  ON "PaymentDispute"("studioId", "status", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentDispute_paymentId_status_idx"
  ON "PaymentDispute"("paymentId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentDispute_providerAccountId_lastProviderEventCreatedAt_idx"
  ON "PaymentDispute"("providerAccountId", "lastProviderEventCreatedAt");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ProviderWebhookEndpoint_providerAccountId_externalEndpointI_key"
  ON "ProviderWebhookEndpoint"("providerAccountId", "externalEndpointId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderWebhookEndpoint_providerAccountId_status_idx"
  ON "ProviderWebhookEndpoint"("providerAccountId", "status");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ProviderWebhookEvent_endpointId_providerEventId_key"
  ON "ProviderWebhookEvent"("endpointId", "providerEventId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderWebhookEvent_status_nextAttemptAt_receivedAt_idx"
  ON "ProviderWebhookEvent"("status", "nextAttemptAt", "receivedAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderWebhookEvent_providerAccountId_providerCreatedAt_idx"
  ON "ProviderWebhookEvent"("providerAccountId", "providerCreatedAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderWebhookEvent_studioId_receivedAt_idx"
  ON "ProviderWebhookEvent"("studioId", "receivedAt");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "Payment_providerAccountId_providerSessionId_key"
  ON "Payment"("providerAccountId", "providerSessionId");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "Payment_providerAccountId_providerTransactionId_key"
  ON "Payment"("providerAccountId", "providerTransactionId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_studioId_provider_createdAt_idx"
  ON "Payment"("studioId", "provider", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_studioId_settledAt_idx"
  ON "Payment"("studioId", "settledAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_providerAccountId_status_createdAt_idx"
  ON "Payment"("providerAccountId", "status", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_paymentRouteId_idx"
  ON "Payment"("paymentRouteId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_locationId_createdAt_idx"
  ON "Payment"("locationId", "createdAt");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "PaymentRefund_providerAccountId_providerRefundId_key"
  ON "PaymentRefund"("providerAccountId", "providerRefundId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentRefund_providerAccountId_status_createdAt_idx"
  ON "PaymentRefund"("providerAccountId", "status", "createdAt");

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "MembershipBillingAttempt_paymentOperationId_key"
  ON "MembershipBillingAttempt"("paymentOperationId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MembershipBillingAttempt_providerBillingAgreementId_idx"
  ON "MembershipBillingAttempt"("providerBillingAgreementId");

BEGIN;

ALTER TABLE "PaymentProviderAccount" VALIDATE CONSTRAINT "PaymentProviderAccount_identity_check";
ALTER TABLE "PaymentProviderAccount" VALIDATE CONSTRAINT "PaymentProviderAccount_disabledAt_check";
ALTER TABLE "PaymentProviderCredentialVersion" VALIDATE CONSTRAINT "PaymentProviderCredentialVersion_shape_check";
ALTER TABLE "PaymentProviderCredentialVersion" VALIDATE CONSTRAINT "PaymentProviderCredentialVersion_oauth_refresh_check";
ALTER TABLE "PaymentRoute" VALIDATE CONSTRAINT "PaymentRoute_scope_check";
ALTER TABLE "ProviderCustomer" VALIDATE CONSTRAINT "ProviderCustomer_external_id_check";
ALTER TABLE "ProviderPaymentMethod" VALIDATE CONSTRAINT "ProviderPaymentMethod_shape_check";
ALTER TABLE "StoredPaymentMandate" VALIDATE CONSTRAINT "StoredPaymentMandate_consent_check";
ALTER TABLE "StoredPaymentMandate" VALIDATE CONSTRAINT "StoredPaymentMandate_authority_origin_check";
ALTER TABLE "ProviderBillingAgreement" VALIDATE CONSTRAINT "ProviderBillingAgreement_one_parent_check";
ALTER TABLE "ProviderBillingAgreement" VALIDATE CONSTRAINT "ProviderBillingAgreement_shape_check";
ALTER TABLE "PaymentOperation" VALIDATE CONSTRAINT "PaymentOperation_request_check";
ALTER TABLE "PaymentOperationAttempt" VALIDATE CONSTRAINT "PaymentOperationAttempt_attemptNumber_check";
ALTER TABLE "PaymentDispute" VALIDATE CONSTRAINT "PaymentDispute_shape_check";
ALTER TABLE "ProviderWebhookEndpoint" VALIDATE CONSTRAINT "ProviderWebhookEndpoint_shape_check";
ALTER TABLE "ProviderWebhookEvent" VALIDATE CONSTRAINT "ProviderWebhookEvent_shape_check";
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_amountMinor_check";
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_provider_currency_check";
ALTER TABLE "PaymentRefund" VALIDATE CONSTRAINT "PaymentRefund_provider_money_check";
ALTER TABLE "PaymentRefund" VALIDATE CONSTRAINT "PaymentRefund_lifecycle_check";
ALTER TABLE "ClientBookingPlan" VALIDATE CONSTRAINT "ClientBookingPlan_stripeProcessor_check";
ALTER TABLE "VaultSubscriber" VALIDATE CONSTRAINT "VaultSubscriber_stripeProcessor_check";
ALTER TABLE "PaymentRefund" VALIDATE CONSTRAINT "PaymentRefund_stripeProcessor_check";

ALTER TABLE "PaymentProviderAccount" VALIDATE CONSTRAINT "PaymentProviderAccount_studioId_fkey";
ALTER TABLE "PaymentProviderCredentialVersion" VALIDATE CONSTRAINT "PaymentProviderCredentialVersion_providerAccountId_fkey";
ALTER TABLE "PaymentProviderAccountCapability" VALIDATE CONSTRAINT "PaymentProviderAccountCapability_providerAccountId_fkey";
ALTER TABLE "PaymentRoute" VALIDATE CONSTRAINT "PaymentRoute_studioId_fkey";
ALTER TABLE "PaymentRoute" VALIDATE CONSTRAINT "PaymentRoute_locationId_fkey";
ALTER TABLE "PaymentRoute" VALIDATE CONSTRAINT "PaymentRoute_providerAccountId_fkey";
ALTER TABLE "ProviderCustomer" VALIDATE CONSTRAINT "ProviderCustomer_providerAccountId_fkey";
ALTER TABLE "ProviderCustomer" VALIDATE CONSTRAINT "ProviderCustomer_studioId_fkey";
ALTER TABLE "ProviderCustomer" VALIDATE CONSTRAINT "ProviderCustomer_clientId_fkey";
ALTER TABLE "ProviderPaymentMethod" VALIDATE CONSTRAINT "ProviderPaymentMethod_providerAccountId_fkey";
ALTER TABLE "ProviderPaymentMethod" VALIDATE CONSTRAINT "ProviderPaymentMethod_providerCustomerId_fkey";
ALTER TABLE "ProviderPaymentMethod" VALIDATE CONSTRAINT "ProviderPaymentMethod_studioId_fkey";
ALTER TABLE "ProviderPaymentMethod" VALIDATE CONSTRAINT "ProviderPaymentMethod_clientId_fkey";
ALTER TABLE "ProviderPaymentMethod" VALIDATE CONSTRAINT "ProviderPaymentMethod_createdFromPaymentId_fkey";
ALTER TABLE "StoredPaymentMandate" VALIDATE CONSTRAINT "StoredPaymentMandate_providerAccountId_fkey";
ALTER TABLE "StoredPaymentMandate" VALIDATE CONSTRAINT "StoredPaymentMandate_providerCustomerId_fkey";
ALTER TABLE "StoredPaymentMandate" VALIDATE CONSTRAINT "StoredPaymentMandate_providerPaymentMethodId_fkey";
ALTER TABLE "StoredPaymentMandate" VALIDATE CONSTRAINT "StoredPaymentMandate_studioId_fkey";
ALTER TABLE "StoredPaymentMandate" VALIDATE CONSTRAINT "StoredPaymentMandate_clientId_fkey";
ALTER TABLE "StoredPaymentMandate" VALIDATE CONSTRAINT "StoredPaymentMandate_initialPaymentId_fkey";
ALTER TABLE "StoredPaymentMandate" VALIDATE CONSTRAINT "StoredPaymentMandate_setupPaymentOperationId_fkey";
ALTER TABLE "StoredPaymentMandate" VALIDATE CONSTRAINT "StoredPaymentMandate_supersededById_fkey";
ALTER TABLE "ProviderBillingAgreement" VALIDATE CONSTRAINT "ProviderBillingAgreement_providerAccountId_fkey";
ALTER TABLE "ProviderBillingAgreement" VALIDATE CONSTRAINT "ProviderBillingAgreement_providerCustomerId_fkey";
ALTER TABLE "ProviderBillingAgreement" VALIDATE CONSTRAINT "ProviderBillingAgreement_providerPaymentMethodId_fkey";
ALTER TABLE "ProviderBillingAgreement" VALIDATE CONSTRAINT "ProviderBillingAgreement_storedPaymentMandateId_fkey";
ALTER TABLE "ProviderBillingAgreement" VALIDATE CONSTRAINT "ProviderBillingAgreement_studioId_fkey";
ALTER TABLE "ProviderBillingAgreement" VALIDATE CONSTRAINT "ProviderBillingAgreement_clientBookingPlanId_fkey";
ALTER TABLE "ProviderBillingAgreement" VALIDATE CONSTRAINT "ProviderBillingAgreement_vaultSubscriberId_fkey";
ALTER TABLE "ProviderBillingAgreement" VALIDATE CONSTRAINT "ProviderBillingAgreement_vaultBundleSubscriptionId_fkey";
ALTER TABLE "PaymentOperation" VALIDATE CONSTRAINT "PaymentOperation_providerAccountId_fkey";
ALTER TABLE "PaymentOperation" VALIDATE CONSTRAINT "PaymentOperation_credentialVersionId_fkey";
ALTER TABLE "PaymentOperation" VALIDATE CONSTRAINT "PaymentOperation_studioId_fkey";
ALTER TABLE "PaymentOperation" VALIDATE CONSTRAINT "PaymentOperation_paymentId_fkey";
ALTER TABLE "PaymentOperation" VALIDATE CONSTRAINT "PaymentOperation_refundId_fkey";
ALTER TABLE "PaymentOperation" VALIDATE CONSTRAINT "PaymentOperation_providerBillingAgreementId_fkey";
ALTER TABLE "PaymentOperationAttempt" VALIDATE CONSTRAINT "PaymentOperationAttempt_operationId_fkey";
ALTER TABLE "PaymentDispute" VALIDATE CONSTRAINT "PaymentDispute_providerAccountId_fkey";
ALTER TABLE "PaymentDispute" VALIDATE CONSTRAINT "PaymentDispute_studioId_fkey";
ALTER TABLE "PaymentDispute" VALIDATE CONSTRAINT "PaymentDispute_paymentId_fkey";
ALTER TABLE "ProviderWebhookEndpoint" VALIDATE CONSTRAINT "ProviderWebhookEndpoint_providerAccountId_fkey";
ALTER TABLE "ProviderWebhookEvent" VALIDATE CONSTRAINT "ProviderWebhookEvent_endpointId_fkey";
ALTER TABLE "ProviderWebhookEvent" VALIDATE CONSTRAINT "ProviderWebhookEvent_providerAccountId_fkey";
ALTER TABLE "ProviderWebhookEvent" VALIDATE CONSTRAINT "ProviderWebhookEvent_studioId_fkey";
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_providerAccountId_fkey";
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_paymentRouteId_fkey";
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_locationId_fkey";
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_providerCustomerRefId_fkey";
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_providerPaymentMethodRefId_fkey";
ALTER TABLE "PaymentRefund" VALIDATE CONSTRAINT "PaymentRefund_providerAccountId_fkey";
ALTER TABLE "MembershipBillingAttempt" VALIDATE CONSTRAINT "MembershipBillingAttempt_paymentOperationId_fkey";
ALTER TABLE "MembershipBillingAttempt" VALIDATE CONSTRAINT "MembershipBillingAttempt_providerBillingAgreementId_fkey";

ALTER TABLE public."PaymentProviderAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentProviderCredentialVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentProviderAccountCapability" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentRoute" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProviderCustomer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProviderPaymentMethod" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StoredPaymentMandate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProviderBillingAgreement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentOperation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentOperationAttempt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentDispute" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProviderWebhookEndpoint" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProviderWebhookEvent" ENABLE ROW LEVEL SECURITY;

-- Supabase grants new public-schema tables to service_role by default. These
-- financial tables are accessed only through the server's direct PostgreSQL
-- connection, so remove that RLS-bypassing path as well as browser roles.
REVOKE ALL PRIVILEGES ON TABLE public."PaymentProviderAccount" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentProviderCredentialVersion" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentProviderAccountCapability" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentRoute" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."ProviderCustomer" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."ProviderPaymentMethod" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."StoredPaymentMandate" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."ProviderBillingAgreement" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentOperation" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentOperationAttempt" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentDispute" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."ProviderWebhookEndpoint" FROM anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public."ProviderWebhookEvent" FROM anon, authenticated, service_role;

COMMIT;

RESET lock_timeout;
