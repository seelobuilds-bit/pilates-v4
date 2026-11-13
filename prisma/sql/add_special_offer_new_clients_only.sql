-- "New customers only" for special offers (Reformed, 13 Nov 2026), like discount codes have.
-- SpecialOffer.newClientsOnly: when true, only a customer with no earlier booking at the studio
-- (cancelled ones don't count) can use the offer, the same rule as a discount code's
-- "New clients only".
-- Additive only: one new column, false everywhere, so nothing changes until a studio ticks the box.
-- Safe to run twice. Run BEFORE the code that reads it is deployed: the offer pages read every
-- SpecialOffer column.

ALTER TABLE "SpecialOffer"
  ADD COLUMN IF NOT EXISTS "newClientsOnly" BOOLEAN NOT NULL DEFAULT false;
