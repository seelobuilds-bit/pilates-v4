BEGIN;

-- Fail quickly rather than queueing behind a busy payments table during rollout.
-- Re-run the idempotent migration in a quieter window if this lock cannot be acquired.
SET LOCAL lock_timeout = '5s';

ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "stripeProcessor" TEXT NOT NULL DEFAULT 'PRIMARY',
  ADD COLUMN IF NOT EXISTS "backupSettlementBatchReference" TEXT,
  ADD COLUMN IF NOT EXISTS "backupSettledAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "backupSettlementPaidAmountMinor" INTEGER,
  ADD COLUMN IF NOT EXISTS "backupSettlementApprovedBy" TEXT;

ALTER TABLE "ClientStripeCustomer"
  ADD COLUMN IF NOT EXISTS "stripeProcessor" TEXT NOT NULL DEFAULT 'PRIMARY';

ALTER TABLE "ClientBookingPlan"
  ADD COLUMN IF NOT EXISTS "stripeProcessor" TEXT NOT NULL DEFAULT 'PRIMARY';

ALTER TABLE "VaultSubscriber"
  ADD COLUMN IF NOT EXISTS "stripeProcessor" TEXT NOT NULL DEFAULT 'PRIMARY';

-- These low-cardinality processor fields intentionally have no standalone indexes.
-- Existing Stripe-object and studio/date indexes cover the operational lookup paths.
-- NOT VALID avoids a rollout-time table scan while still enforcing each constraint for
-- new and updated rows. Validate them later using the runbook procedure.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'Payment_stripeProcessor_check'
      AND conrelid = '"Payment"'::regclass
  ) THEN
    ALTER TABLE "Payment"
      ADD CONSTRAINT "Payment_stripeProcessor_check"
      CHECK ("stripeProcessor" IN ('PRIMARY', 'BACKUP')) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'Payment_backupSettlement_fields_check'
      AND conrelid = '"Payment"'::regclass
  ) THEN
    ALTER TABLE "Payment"
      ADD CONSTRAINT "Payment_backupSettlement_fields_check"
      CHECK (
        (
          "backupSettlementBatchReference" IS NULL
          AND "backupSettledAt" IS NULL
          AND "backupSettlementPaidAmountMinor" IS NULL
          AND "backupSettlementApprovedBy" IS NULL
        )
        OR
        (
          "stripeProcessor" = 'BACKUP'
          AND
          NULLIF(BTRIM("backupSettlementBatchReference"), '') IS NOT NULL
          AND "backupSettledAt" IS NOT NULL
          AND "backupSettlementPaidAmountMinor" IS NOT NULL
          AND "backupSettlementPaidAmountMinor" >= 0
          AND NULLIF(BTRIM("backupSettlementApprovedBy"), '') IS NOT NULL
        )
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ClientStripeCustomer_stripeProcessor_check'
      AND conrelid = '"ClientStripeCustomer"'::regclass
  ) THEN
    ALTER TABLE "ClientStripeCustomer"
      ADD CONSTRAINT "ClientStripeCustomer_stripeProcessor_check"
      CHECK ("stripeProcessor" IN ('PRIMARY', 'BACKUP')) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ClientBookingPlan_stripeProcessor_check'
      AND conrelid = '"ClientBookingPlan"'::regclass
  ) THEN
    ALTER TABLE "ClientBookingPlan"
      ADD CONSTRAINT "ClientBookingPlan_stripeProcessor_check"
      CHECK ("stripeProcessor" IN ('PRIMARY', 'BACKUP')) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'VaultSubscriber_stripeProcessor_check'
      AND conrelid = '"VaultSubscriber"'::regclass
  ) THEN
    ALTER TABLE "VaultSubscriber"
      ADD CONSTRAINT "VaultSubscriber_stripeProcessor_check"
      CHECK ("stripeProcessor" IN ('PRIMARY', 'BACKUP')) NOT VALID;
  END IF;
END $$;

COMMIT;
