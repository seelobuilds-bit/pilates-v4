-- "2 weeks unlimited" for refer a friend (Reformed, 9 Nov 2026).
-- 1. SpecialOffer.unlimited: an offer can be "Unlimited classes for N days" (one class a day).
-- 2. StudioReferralProgram.friendOfferId: the special offer a member's share link opens for the
--    friend (instead of a friend discount code).
-- Additive only: two new columns, empty/false everywhere, so nothing changes until a studio ticks
-- "Unlimited classes" on an offer or picks an offer for friends. Safe to run twice. Run BEFORE the
-- code that reads them is deployed: the offer and refer-a-friend pages read every column.

ALTER TABLE "SpecialOffer"
  ADD COLUMN IF NOT EXISTS "unlimited" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "StudioReferralProgram"
  ADD COLUMN IF NOT EXISTS "friendOfferId" TEXT;
