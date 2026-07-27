BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$ BEGIN
  CREATE TYPE "PromotionDiscountType" AS ENUM ('PERCENT_OFF', 'AMOUNT_OFF');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PromotionPurchaseType" AS ENUM ('SINGLE', 'INTRO', 'PACK', 'MEMBERSHIP');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PromotionRedemptionStatus" AS ENUM ('RESERVED', 'REDEEMED', 'RELEASED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "Promotion" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "normalizedCode" TEXT NOT NULL,
  "description" TEXT,
  "discountType" "PromotionDiscountType" NOT NULL,
  "percentOff" DOUBLE PRECISION,
  "amountOffMinor" INTEGER,
  "currency" TEXT,
  "minimumSubtotalMinor" INTEGER,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "maxRedemptions" INTEGER,
  "maxRedemptionsPerClient" INTEGER NOT NULL DEFAULT 1,
  "newClientsOnly" BOOLEAN NOT NULL DEFAULT false,
  "appliesTo" "PromotionPurchaseType"[] NOT NULL DEFAULT ARRAY['SINGLE', 'INTRO', 'PACK', 'MEMBERSHIP']::"PromotionPurchaseType"[],
  "locationIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "classTypeIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "Promotion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Promotion_discount_shape_check" CHECK (
    ("discountType" = 'PERCENT_OFF' AND "percentOff" > 0 AND "percentOff" < 100 AND "amountOffMinor" IS NULL)
    OR
    ("discountType" = 'AMOUNT_OFF' AND "amountOffMinor" > 0 AND "percentOff" IS NULL)
  ),
  CONSTRAINT "Promotion_dates_check" CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "endsAt" > "startsAt"),
  CONSTRAINT "Promotion_limits_check" CHECK (
    ("maxRedemptions" IS NULL OR "maxRedemptions" > 0)
    AND "maxRedemptionsPerClient" > 0
    AND ("minimumSubtotalMinor" IS NULL OR "minimumSubtotalMinor" > 0)
  )
);

CREATE TABLE IF NOT EXISTS "PromotionRedemption" (
  "id" TEXT NOT NULL,
  "status" "PromotionRedemptionStatus" NOT NULL DEFAULT 'RESERVED',
  "reservationKey" TEXT NOT NULL,
  "codeSnapshot" TEXT NOT NULL,
  "nameSnapshot" TEXT NOT NULL,
  "bookingType" TEXT NOT NULL,
  "subtotalMinor" INTEGER NOT NULL,
  "discountAmountMinor" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "reservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reservationExpiresAt" TIMESTAMP(3) NOT NULL,
  "redeemedAt" TIMESTAMP(3),
  "releasedAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "promotionId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "paymentId" TEXT,
  CONSTRAINT "PromotionRedemption_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PromotionRedemption_amounts_check" CHECK (
    "subtotalMinor" > 0
    AND "discountAmountMinor" > 0
    AND "discountAmountMinor" < "subtotalMinor"
  )
);

ALTER TABLE "Campaign" ADD COLUMN IF NOT EXISTS "promotionId" TEXT;
ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "subtotalAmount" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "discountAmount" DOUBLE PRECISION;

CREATE UNIQUE INDEX IF NOT EXISTS "Promotion_studioId_normalizedCode_key" ON "Promotion"("studioId", "normalizedCode");
CREATE INDEX IF NOT EXISTS "Promotion_studioId_active_startsAt_endsAt_idx" ON "Promotion"("studioId", "active", "startsAt", "endsAt");
CREATE UNIQUE INDEX IF NOT EXISTS "PromotionRedemption_reservationKey_key" ON "PromotionRedemption"("reservationKey");
CREATE UNIQUE INDEX IF NOT EXISTS "PromotionRedemption_paymentId_key" ON "PromotionRedemption"("paymentId");
CREATE INDEX IF NOT EXISTS "PromotionRedemption_promotionId_status_reservationExpiresAt_idx" ON "PromotionRedemption"("promotionId", "status", "reservationExpiresAt");
CREATE INDEX IF NOT EXISTS "PromotionRedemption_promotionId_clientId_status_idx" ON "PromotionRedemption"("promotionId", "clientId", "status");
CREATE INDEX IF NOT EXISTS "PromotionRedemption_studioId_createdAt_idx" ON "PromotionRedemption"("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "Campaign_promotionId_idx" ON "Campaign"("promotionId");

DO $$ BEGIN
  ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_promotionId_fkey"
    FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_promotionId_fkey"
    FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public."Promotion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PromotionRedemption" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."Promotion" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."PromotionRedemption" FROM anon, authenticated;

COMMIT;
