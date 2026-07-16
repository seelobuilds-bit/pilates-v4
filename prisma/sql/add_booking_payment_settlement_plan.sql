-- Additive, nullable rollout for durable class-booking settlement plans.
-- Existing payments continue through the conservative legacy recovery path.
ALTER TABLE public."Payment"
  ADD COLUMN IF NOT EXISTS "bookingSettlementPlan" JSONB,
  ADD COLUMN IF NOT EXISTS "bookingSettlementPlanHash" TEXT;

ALTER TABLE public."Payment"
  DROP CONSTRAINT IF EXISTS "Payment_bookingSettlementPlan_pair_check";

ALTER TABLE public."Payment"
  ADD CONSTRAINT "Payment_bookingSettlementPlan_pair_check"
  CHECK (
    ("bookingSettlementPlan" IS NULL AND "bookingSettlementPlanHash" IS NULL)
    OR
    ("bookingSettlementPlan" IS NOT NULL AND "bookingSettlementPlanHash" ~ '^[0-9a-f]{64}$')
  ) NOT VALID;

ALTER TABLE public."Payment"
  VALIDATE CONSTRAINT "Payment_bookingSettlementPlan_pair_check";
