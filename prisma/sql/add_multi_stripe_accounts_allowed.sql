ALTER TABLE "Studio"
  ADD COLUMN IF NOT EXISTS "multiStripeAccountsAllowed" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Studio"
SET "multiStripeAccountsAllowed" = true
WHERE "multiStripeAccountsEnabled" = true;
