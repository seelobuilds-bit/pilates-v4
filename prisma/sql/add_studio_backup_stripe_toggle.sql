BEGIN;

-- HQ uses this shared flag to route new payment attempts for one studio at a
-- time. Existing studios remain on primary Stripe until HQ explicitly enables
-- them. No index is needed for a low-cardinality field read by primary key.
SET LOCAL lock_timeout = '5s';

ALTER TABLE "Studio"
  ADD COLUMN IF NOT EXISTS "backupStripeEnabled" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
