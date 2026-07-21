ALTER TABLE "StudioAppConfig"
  ADD COLUMN IF NOT EXISTS "giftCreditConfig" JSONB;

DO $$ BEGIN
  ALTER TYPE "ClientCreditGrantKind" ADD VALUE IF NOT EXISTS 'GIFT';
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "PaymentOrigin" ADD VALUE IF NOT EXISTS 'GIFT';
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "GiftPurchaseStatus" AS ENUM (
    'PENDING_PAYMENT', 'READY_TO_CLAIM', 'CLAIMED', 'EXPIRED', 'VOID', 'REFUNDED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "GiftDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "GiftPurchase" (
  "id" TEXT NOT NULL,
  "status" "GiftPurchaseStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
  "deliveryStatus" "GiftDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "recipientFirstName" TEXT NOT NULL,
  "recipientLastName" TEXT NOT NULL,
  "recipientEmail" TEXT NOT NULL,
  "personalMessage" TEXT,
  "claimTokenHash" TEXT NOT NULL,
  "claimTokenLastFour" TEXT NOT NULL,
  "offerId" TEXT NOT NULL,
  "offerLabel" TEXT NOT NULL,
  "bookingType" TEXT NOT NULL,
  "credits" INTEGER NOT NULL,
  "expiresAfterDays" INTEGER,
  "offerSnapshot" JSONB NOT NULL,
  "claimExpiresAt" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "claimedAt" TIMESTAMP(3),
  "deliveryFailureMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  "purchaserClientId" TEXT NOT NULL,
  "recipientClientId" TEXT,
  "paymentId" TEXT NOT NULL,
  "creditGrantId" TEXT,
  CONSTRAINT "GiftPurchase_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GiftPurchase_credits_check" CHECK ("credits" > 0),
  CONSTRAINT "GiftPurchase_bookingType_check" CHECK ("bookingType" IN ('single', 'pack')),
  CONSTRAINT "GiftPurchase_expiresAfterDays_check" CHECK ("expiresAfterDays" IS NULL OR "expiresAfterDays" > 0)
);

CREATE TABLE IF NOT EXISTS "GiftPurchaseEvent" (
  "id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "giftPurchaseId" TEXT NOT NULL,
  CONSTRAINT "GiftPurchaseEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "GiftPurchase_claimTokenHash_key" ON "GiftPurchase"("claimTokenHash");
CREATE UNIQUE INDEX IF NOT EXISTS "GiftPurchase_paymentId_key" ON "GiftPurchase"("paymentId");
CREATE UNIQUE INDEX IF NOT EXISTS "GiftPurchase_creditGrantId_key" ON "GiftPurchase"("creditGrantId");
CREATE INDEX IF NOT EXISTS "GiftPurchase_studioId_status_createdAt_idx" ON "GiftPurchase"("studioId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "GiftPurchase_studioId_recipientEmail_idx" ON "GiftPurchase"("studioId", "recipientEmail");
CREATE INDEX IF NOT EXISTS "GiftPurchase_purchaserClientId_createdAt_idx" ON "GiftPurchase"("purchaserClientId", "createdAt");
CREATE INDEX IF NOT EXISTS "GiftPurchase_recipientClientId_createdAt_idx" ON "GiftPurchase"("recipientClientId", "createdAt");
CREATE INDEX IF NOT EXISTS "GiftPurchaseEvent_giftPurchaseId_createdAt_idx" ON "GiftPurchaseEvent"("giftPurchaseId", "createdAt");
CREATE INDEX IF NOT EXISTS "GiftPurchaseEvent_studioId_createdAt_idx" ON "GiftPurchaseEvent"("studioId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "GiftPurchase" ADD CONSTRAINT "GiftPurchase_credits_check" CHECK ("credits" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "GiftPurchase" ADD CONSTRAINT "GiftPurchase_bookingType_check" CHECK ("bookingType" IN ('single', 'pack'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "GiftPurchase" ADD CONSTRAINT "GiftPurchase_expiresAfterDays_check" CHECK ("expiresAfterDays" IS NULL OR "expiresAfterDays" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "GiftPurchase" ADD CONSTRAINT "GiftPurchase_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "GiftPurchase" ADD CONSTRAINT "GiftPurchase_purchaserClientId_fkey"
    FOREIGN KEY ("purchaserClientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "GiftPurchase" ADD CONSTRAINT "GiftPurchase_recipientClientId_fkey"
    FOREIGN KEY ("recipientClientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "GiftPurchase" ADD CONSTRAINT "GiftPurchase_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "GiftPurchase" ADD CONSTRAINT "GiftPurchase_creditGrantId_fkey"
    FOREIGN KEY ("creditGrantId") REFERENCES "ClientCreditGrant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "GiftPurchaseEvent" ADD CONSTRAINT "GiftPurchaseEvent_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "GiftPurchaseEvent" ADD CONSTRAINT "GiftPurchaseEvent_giftPurchaseId_fkey"
    FOREIGN KEY ("giftPurchaseId") REFERENCES "GiftPurchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public."GiftPurchase" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."GiftPurchaseEvent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."GiftPurchase" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."GiftPurchaseEvent" FROM anon, authenticated;
