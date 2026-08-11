-- Incremental compatibility migration for databases that already ran the
-- historical PRIMARY/BACKUP Stripe processor migration before the
-- provider-neutral payment foundation was introduced.

SET lock_timeout = '5s';

BEGIN;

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
END $$;

COMMIT;

-- Validation scans existing rows without weakening enforcement for new rows.
BEGIN;
ALTER TABLE "ClientBookingPlan" VALIDATE CONSTRAINT "ClientBookingPlan_stripeProcessor_check";
ALTER TABLE "VaultSubscriber" VALIDATE CONSTRAINT "VaultSubscriber_stripeProcessor_check";
ALTER TABLE "PaymentRefund" VALIDATE CONSTRAINT "PaymentRefund_stripeProcessor_check";
COMMIT;
