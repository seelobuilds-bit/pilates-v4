BEGIN;

-- Refund lifecycle state is additive and defaults to no rows for existing
-- payments. Fail quickly instead of waiting behind live payment traffic.
SET LOCAL lock_timeout = '5s';

-- Preserve the exact cash portion allocated to each booking seat. Existing
-- rows remain NULL and are treated as historical/unknown rather than guessed.
ALTER TABLE "Booking"
  ADD COLUMN IF NOT EXISTS "cashPaidAmountMinor" INTEGER;

ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "bookingCashAllocations" JSONB;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'Booking_cashPaidAmountMinor_check'
      AND conrelid = '"Booking"'::regclass
  ) THEN
    ALTER TABLE "Booking"
      ADD CONSTRAINT "Booking_cashPaidAmountMinor_check"
      CHECK ("cashPaidAmountMinor" IS NULL OR "cashPaidAmountMinor" >= 0) NOT VALID;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type
    WHERE typname = 'PaymentRefundStatus'
  ) THEN
    CREATE TYPE "PaymentRefundStatus" AS ENUM (
      'REQUESTING',
      'PENDING',
      'REQUIRES_ACTION',
      'SUCCEEDED',
      'FAILED',
      'CANCELED'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "PaymentRefund" (
  "id" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "bookingId" TEXT,
  "operationKey" TEXT NOT NULL,
  "attemptNumber" INTEGER NOT NULL DEFAULT 1,
  "stripeIdempotencyKey" TEXT NOT NULL,
  "stripeRefundId" TEXT,
  "stripeProcessor" TEXT NOT NULL,
  "stripeAccountScopeId" TEXT NOT NULL,
  "amountMinor" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "reason" TEXT,
  "status" "PaymentRefundStatus" NOT NULL DEFAULT 'REQUESTING',
  "pendingReason" TEXT,
  "failureReason" TEXT,
  "lastStripeEventId" TEXT,
  "lastStripeEventCreatedAt" TIMESTAMP(3),
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PaymentRefund_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  -- Reconcile an earlier draft of this still-pending migration if it was
  -- applied outside the rollout checklist. Refund audit parents must never be
  -- cascaded away.
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_paymentId_fkey'
      AND conrelid = '"PaymentRefund"'::regclass
      AND confdeltype <> 'r'
  ) THEN
    ALTER TABLE "PaymentRefund"
      DROP CONSTRAINT "PaymentRefund_paymentId_fkey";
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_paymentId_fkey'
      AND conrelid = '"PaymentRefund"'::regclass
  ) THEN
    ALTER TABLE "PaymentRefund"
      ADD CONSTRAINT "PaymentRefund_paymentId_fkey"
      FOREIGN KEY ("paymentId") REFERENCES "Payment"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_studioId_fkey'
      AND conrelid = '"PaymentRefund"'::regclass
      AND confdeltype <> 'r'
  ) THEN
    ALTER TABLE "PaymentRefund"
      DROP CONSTRAINT "PaymentRefund_studioId_fkey";
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_studioId_fkey'
      AND conrelid = '"PaymentRefund"'::regclass
  ) THEN
    ALTER TABLE "PaymentRefund"
      ADD CONSTRAINT "PaymentRefund_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_bookingId_fkey'
      AND conrelid = '"PaymentRefund"'::regclass
      AND confdeltype <> 'r'
  ) THEN
    ALTER TABLE "PaymentRefund"
      DROP CONSTRAINT "PaymentRefund_bookingId_fkey";
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_bookingId_fkey'
      AND conrelid = '"PaymentRefund"'::regclass
  ) THEN
    ALTER TABLE "PaymentRefund"
      ADD CONSTRAINT "PaymentRefund_bookingId_fkey"
      FOREIGN KEY ("bookingId") REFERENCES "Booking"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_stripeProcessor_check'
      AND conrelid = '"PaymentRefund"'::regclass
  ) THEN
    ALTER TABLE "PaymentRefund"
      ADD CONSTRAINT "PaymentRefund_stripeProcessor_check"
      CHECK ("stripeProcessor" IN ('PRIMARY', 'BACKUP')) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_amount_currency_check'
      AND conrelid = '"PaymentRefund"'::regclass
  ) THEN
    ALTER TABLE "PaymentRefund"
      ADD CONSTRAINT "PaymentRefund_amount_currency_check"
      CHECK (
        "amountMinor" > 0
        AND "currency" ~ '^[a-z]{3}$'
        AND NULLIF(BTRIM("stripeAccountScopeId"), '') IS NOT NULL
        AND NULLIF(BTRIM("studioId"), '') IS NOT NULL
        AND NULLIF(BTRIM("operationKey"), '') IS NOT NULL
        AND "attemptNumber" > 0
        AND NULLIF(BTRIM("stripeIdempotencyKey"), '') IS NOT NULL
        AND NULLIF(BTRIM("source"), '') IS NOT NULL
        AND ("reason" IS NULL OR NULLIF(BTRIM("reason"), '') IS NOT NULL)
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PaymentRefund_lifecycle_check'
      AND conrelid = '"PaymentRefund"'::regclass
  ) THEN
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
          AND NULLIF(BTRIM("stripeRefundId"), '') IS NOT NULL
          AND "completedAt" IS NULL
        )
        OR
        (
          "status" = 'SUCCEEDED'
          AND "source" <> 'LEGACY_BASELINE'
          AND NULLIF(BTRIM("stripeRefundId"), '') IS NOT NULL
          AND "completedAt" IS NOT NULL
        )
        OR
        (
          "status" = 'SUCCEEDED'
          AND "source" = 'LEGACY_BASELINE'
          AND "stripeRefundId" IS NULL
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
          AND NULLIF(BTRIM("stripeRefundId"), '') IS NOT NULL
          AND "completedAt" IS NOT NULL
        )
      ) NOT VALID;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentRefund_paymentId_operationKey_attemptNumber_key"
  ON "PaymentRefund"("paymentId", "operationKey", "attemptNumber");

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentRefund_stripeIdempotencyKey_key"
  ON "PaymentRefund"("stripeIdempotencyKey");

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentRefund_stripeProcessor_stripeAccountScopeId_stripeRefundId_key"
  ON "PaymentRefund"("stripeProcessor", "stripeAccountScopeId", "stripeRefundId");

CREATE INDEX IF NOT EXISTS "PaymentRefund_paymentId_status_idx"
  ON "PaymentRefund"("paymentId", "status");

CREATE INDEX IF NOT EXISTS "PaymentRefund_bookingId_idx"
  ON "PaymentRefund"("bookingId");

CREATE INDEX IF NOT EXISTS "PaymentRefund_studioId_status_createdAt_idx"
  ON "PaymentRefund"("studioId", "status", "createdAt");

CREATE INDEX IF NOT EXISTS "PaymentRefund_stripeProcessor_stripeAccountScopeId_idx"
  ON "PaymentRefund"("stripeProcessor", "stripeAccountScopeId");

-- This is a new, empty ledger during the foundation rollout, so validating the
-- deferred constraints here is bounded and avoids shipping an unvalidated FK.
ALTER TABLE "PaymentRefund"
  VALIDATE CONSTRAINT "PaymentRefund_paymentId_fkey";

ALTER TABLE "PaymentRefund"
  VALIDATE CONSTRAINT "PaymentRefund_studioId_fkey";

ALTER TABLE "PaymentRefund"
  VALIDATE CONSTRAINT "PaymentRefund_bookingId_fkey";

ALTER TABLE "PaymentRefund"
  VALIDATE CONSTRAINT "PaymentRefund_stripeProcessor_check";

ALTER TABLE "PaymentRefund"
  VALIDATE CONSTRAINT "PaymentRefund_amount_currency_check";

ALTER TABLE "PaymentRefund"
  VALIDATE CONSTRAINT "PaymentRefund_lifecycle_check";

ALTER TABLE public."PaymentRefund" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."PaymentRefund" FROM anon, authenticated;

COMMIT;
