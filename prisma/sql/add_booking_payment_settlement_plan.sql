-- Additive, nullable rollout for durable class-booking settlement plans.
-- Existing payments continue through the conservative legacy recovery path.
BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Payment"
  ADD COLUMN IF NOT EXISTS "bookingSettlementPlan" JSONB,
  ADD COLUMN IF NOT EXISTS "bookingSettlementPlanHash" TEXT;

DO $$
DECLARE
  existing_definition TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid)
  INTO existing_definition
  FROM pg_constraint
  WHERE conrelid = 'public."Payment"'::regclass
    AND conname = 'Payment_bookingSettlementPlan_pair_check';

  -- Staging may already have the earlier definition, whose CHECK could
  -- evaluate to SQL NULL when the hash itself was NULL. Replace that version
  -- atomically so a failed rollout can never leave the table unconstrained.
  IF existing_definition IS NOT NULL
     AND position('"bookingSettlementPlanHash" IS NOT NULL' IN existing_definition) = 0 THEN
    ALTER TABLE public."Payment"
      DROP CONSTRAINT "Payment_bookingSettlementPlan_pair_check";
    existing_definition := NULL;
  END IF;

  IF existing_definition IS NULL THEN
    ALTER TABLE public."Payment"
      ADD CONSTRAINT "Payment_bookingSettlementPlan_pair_check"
      CHECK (
        (
          "bookingSettlementPlan" IS NULL
          AND "bookingSettlementPlanHash" IS NULL
        )
        OR
        (
          "bookingSettlementPlan" IS NOT NULL
          AND "bookingSettlementPlanHash" IS NOT NULL
          AND "bookingSettlementPlanHash" ~ '^[0-9a-f]{64}$'
        )
      ) NOT VALID;
  END IF;
END
$$;

COMMIT;

-- Validate separately so the stronger structural lock is released before the
-- existing Payment rows are scanned. Normal payment reads/writes can continue.
BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Payment"
  VALIDATE CONSTRAINT "Payment_bookingSettlementPlan_pair_check";

COMMIT;
