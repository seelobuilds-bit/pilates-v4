-- Refer a friend's free-class reward is a one-use 100%-off code. The app only lets it make one place
-- in one drop-in class free; packs, memberships and two places are refused. The discount-code rule
-- from add_promotions_and_discount_codes.sql only allowed 1 to 99% off, so every free-class reward
-- failed to save (found testing on staging, 28 October 2026). This lets a code be 100% off.
-- Owners still can't make a 100%-off code themselves: the Discount codes form allows 1 to 99%.
-- Changes one check rule on "Promotion"; no rows change. Safe to run twice.
BEGIN;
ALTER TABLE "Promotion" DROP CONSTRAINT IF EXISTS "Promotion_discount_shape_check";
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_discount_shape_check" CHECK (
  ("discountType" = 'PERCENT_OFF' AND "percentOff" > 0 AND "percentOff" <= 100 AND "amountOffMinor" IS NULL)
  OR
  ("discountType" = 'AMOUNT_OFF' AND "amountOffMinor" > 0 AND "percentOff" IS NULL)
);
COMMIT;
