-- Marketing upgrade (29 September 2026). Safe to run more than once.
--   * A/B tests: a second version of a campaign email or an automation email step.
--   * "Class pack running low" automation trigger and its credits threshold.
--   * Special offer links that sell the credits without picking a class.
--   * Indexes for the "who opened / clicked" lists on campaigns and automations.
-- Every column is nullable or has a default, so nothing existing changes. Apply BEFORE the
-- release: the app reads these columns on every campaign, automation and offer query.

-- ADD VALUE must run outside a transaction block, so keep it as a bare statement.
ALTER TYPE "AutomationTrigger" ADD VALUE IF NOT EXISTS 'CREDITS_LOW';

ALTER TABLE "Campaign"
  ADD COLUMN IF NOT EXISTS "abTestEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "variantBSubject" TEXT,
  ADD COLUMN IF NOT EXISTS "variantBBody" TEXT,
  ADD COLUMN IF NOT EXISTS "variantBHtmlBody" TEXT;

ALTER TABLE "CampaignDelivery"
  ADD COLUMN IF NOT EXISTS "variant" TEXT;

ALTER TABLE "Automation"
  ADD COLUMN IF NOT EXISTS "creditsThreshold" INTEGER;

ALTER TABLE "AutomationStep"
  ADD COLUMN IF NOT EXISTS "variantB" JSONB;

ALTER TABLE "AutomationJob"
  ADD COLUMN IF NOT EXISTS "variant" TEXT;

ALTER TABLE "SpecialOffer"
  ADD COLUMN IF NOT EXISTS "creditsOnly" BOOLEAN NOT NULL DEFAULT false;

-- Built without locking the busy Message table. CONCURRENTLY can't run inside a transaction
-- block, so run this file with psql -f (each statement commits on its own).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Message_campaignId_idx" ON "Message"("campaignId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Message_automationId_createdAt_idx" ON "Message"("automationId", "createdAt");
