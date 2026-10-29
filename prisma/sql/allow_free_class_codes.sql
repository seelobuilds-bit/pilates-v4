-- Free-class codes: Refer a friend's free-class reward (a one-use 100%-off code) and the free-class
-- vouchers from 26 September (a code worth at least the class price). The app only lets either make
-- one place in one drop-in class free; packs, memberships and two places are refused.
-- Two rules from add_promotions_and_discount_codes.sql blocked them (found testing on staging,
-- 28 October 2026):
--   Promotion_discount_shape_check allowed only 1 to 99% off, so every free-class reward failed to save.
--   PromotionRedemption_amounts_check required the discount to be less than the price, so booking a
--   class free with any code was refused (live has 0 free uses ever).
-- This allows a code to be 100% off and a use to cover the whole price. Owners still can't make a
-- 100%-off code themselves: the Discount codes form allows 1 to 99%.
-- Changes two check rules; no rows change. Safe to run twice.
BEGIN;
ALTER TABLE "Promotion" DROP CONSTRAINT IF EXISTS "Promotion_discount_shape_check";
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_discount_shape_check" CHECK (
  ("discountType" = 'PERCENT_OFF' AND "percentOff" > 0 AND "percentOff" <= 100 AND "amountOffMinor" IS NULL)
  OR
  ("discountType" = 'AMOUNT_OFF' AND "amountOffMinor" > 0 AND "percentOff" IS NULL)
);
ALTER TABLE "PromotionRedemption" DROP CONSTRAINT IF EXISTS "PromotionRedemption_amounts_check";
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_amounts_check" CHECK (
  "subtotalMinor" > 0
  AND "discountAmountMinor" > 0
  AND "discountAmountMinor" <= "subtotalMinor"
);
COMMIT;
