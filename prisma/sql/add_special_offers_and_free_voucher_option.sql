-- Special offer links (Marketing > Offers) and the per-code "give the use back" option for
-- discount codes that make a class free. Sprint 25 September 2026.
-- Additive only: one enum, three new tables and one new Promotion column with a default.
-- Safe to run more than once. Apply BEFORE the matching code is released: the app reads
-- "Promotion"."releaseOnFreeCancel" whenever a discount code is used.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'SpecialOfferAudience') THEN
    CREATE TYPE "SpecialOfferAudience" AS ENUM ('ANYONE', 'RECIPIENTS');
  END IF;
END $$;

ALTER TABLE "Promotion" ADD COLUMN IF NOT EXISTS "releaseOnFreeCancel" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "SpecialOffer" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "linkToken" TEXT NOT NULL,
  "credits" INTEGER NOT NULL,
  "validityDays" INTEGER,
  "classTypeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "prices" JSONB NOT NULL,
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "maxRedemptions" INTEGER,
  "maxRedemptionsPerClient" INTEGER NOT NULL DEFAULT 1,
  "audience" "SpecialOfferAudience" NOT NULL DEFAULT 'ANYONE',
  "segmentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "endedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "SpecialOffer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SpecialOfferRedemption" (
  "id" TEXT NOT NULL,
  "status" "PromotionRedemptionStatus" NOT NULL DEFAULT 'RESERVED',
  "reservationKey" TEXT NOT NULL,
  "nameSnapshot" TEXT NOT NULL,
  "credits" INTEGER NOT NULL,
  "amountMinor" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "locationId" TEXT,
  "reservationExpiresAt" TIMESTAMP(3) NOT NULL,
  "redeemedAt" TIMESTAMP(3),
  "releasedAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "offerId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "paymentId" TEXT,
  CONSTRAINT "SpecialOfferRedemption_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SpecialOfferRecipient" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "offerId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  CONSTRAINT "SpecialOfferRecipient_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SpecialOffer_linkToken_key" ON "SpecialOffer" ("linkToken");
CREATE INDEX IF NOT EXISTS "SpecialOffer_studioId_createdAt_idx" ON "SpecialOffer" ("studioId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "SpecialOfferRedemption_reservationKey_key" ON "SpecialOfferRedemption" ("reservationKey");
CREATE UNIQUE INDEX IF NOT EXISTS "SpecialOfferRedemption_paymentId_key" ON "SpecialOfferRedemption" ("paymentId");
CREATE INDEX IF NOT EXISTS "SpecialOfferRedemption_offerId_status_reservationExpiresAt_idx"
  ON "SpecialOfferRedemption" ("offerId", "status", "reservationExpiresAt");
CREATE INDEX IF NOT EXISTS "SpecialOfferRedemption_offerId_clientId_status_idx"
  ON "SpecialOfferRedemption" ("offerId", "clientId", "status");
CREATE INDEX IF NOT EXISTS "SpecialOfferRedemption_studioId_createdAt_idx" ON "SpecialOfferRedemption" ("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "SpecialOfferRecipient_clientId_idx" ON "SpecialOfferRecipient" ("clientId");
CREATE UNIQUE INDEX IF NOT EXISTS "SpecialOfferRecipient_offerId_clientId_key" ON "SpecialOfferRecipient" ("offerId", "clientId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SpecialOffer_studioId_fkey') THEN
    ALTER TABLE "SpecialOffer" ADD CONSTRAINT "SpecialOffer_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SpecialOfferRedemption_offerId_fkey') THEN
    ALTER TABLE "SpecialOfferRedemption" ADD CONSTRAINT "SpecialOfferRedemption_offerId_fkey"
      FOREIGN KEY ("offerId") REFERENCES "SpecialOffer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SpecialOfferRedemption_studioId_fkey') THEN
    ALTER TABLE "SpecialOfferRedemption" ADD CONSTRAINT "SpecialOfferRedemption_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SpecialOfferRedemption_clientId_fkey') THEN
    ALTER TABLE "SpecialOfferRedemption" ADD CONSTRAINT "SpecialOfferRedemption_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SpecialOfferRedemption_paymentId_fkey') THEN
    ALTER TABLE "SpecialOfferRedemption" ADD CONSTRAINT "SpecialOfferRedemption_paymentId_fkey"
      FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SpecialOfferRecipient_offerId_fkey') THEN
    ALTER TABLE "SpecialOfferRecipient" ADD CONSTRAINT "SpecialOfferRecipient_offerId_fkey"
      FOREIGN KEY ("offerId") REFERENCES "SpecialOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SpecialOfferRecipient_clientId_fkey') THEN
    ALTER TABLE "SpecialOfferRecipient" ADD CONSTRAINT "SpecialOfferRecipient_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE public."SpecialOffer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SpecialOfferRedemption" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SpecialOfferRecipient" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."SpecialOffer" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."SpecialOfferRedemption" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."SpecialOfferRecipient" FROM anon, authenticated;
