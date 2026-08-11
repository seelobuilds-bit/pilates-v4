\set ON_ERROR_STOP on

SET lock_timeout = '3s';
SET statement_timeout = '2min';

BEGIN;

DO $$
BEGIN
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

COMMIT;

ALTER TABLE "PaymentRefund"
  VALIDATE CONSTRAINT "PaymentRefund_lifecycle_check";
