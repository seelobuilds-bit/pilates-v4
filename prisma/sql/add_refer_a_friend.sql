-- Refer a friend (Marketing > Offers > Refer a friend): the studio's programme settings, each
-- member's share link, the friends who joined through a link and the rewards given. Additive only:
-- three enums and four new tables, nothing else changes. Safe to run twice. Nothing shows until
-- CURRENT turns on "Refer a friend" for a studio on the Features & rules tab and the studio turns
-- its programme on.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ReferralRewardType') THEN
    CREATE TYPE "ReferralRewardType" AS ENUM ('FREE_CLASS', 'PERCENT_OFF');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ReferralQualifyOn') THEN
    CREATE TYPE "ReferralQualifyOn" AS ENUM ('FIRST_BOOKING_OR_PURCHASE', 'FIRST_PAYMENT', 'FIRST_CLASS');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ClientReferralStatus') THEN
    CREATE TYPE "ClientReferralStatus" AS ENUM ('JOINED', 'QUALIFIED', 'REWARDED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "StudioReferralProgram" (
  "id" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "rewardType" "ReferralRewardType" NOT NULL DEFAULT 'FREE_CLASS',
  "rewardPercentOff" DOUBLE PRECISION,
  "rewardAppliesTo" "PromotionPurchaseType"[] DEFAULT ARRAY['SINGLE', 'INTRO', 'PACK', 'MEMBERSHIP']::"PromotionPurchaseType"[],
  "rewardValidDays" INTEGER NOT NULL DEFAULT 90,
  "friendsPerReward" INTEGER NOT NULL DEFAULT 1,
  "maxRewardsPerMember" INTEGER,
  "qualifyOn" "ReferralQualifyOn" NOT NULL DEFAULT 'FIRST_BOOKING_OR_PURCHASE',
  "friendPromotionId" TEXT,
  "emailFriendCode" BOOLEAN NOT NULL DEFAULT true,
  "shareMessage" TEXT,
  "emailSubject" TEXT,
  "emailBody" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "StudioReferralProgram_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ClientReferralLink" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "opens" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "clientId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "ClientReferralLink_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ClientReferralReward" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3),
  "emailedAt" TIMESTAMP(3),
  "emailAttempts" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "clientId" TEXT NOT NULL,
  "promotionId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "ClientReferralReward_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ClientReferral" (
  "id" TEXT NOT NULL,
  "status" "ClientReferralStatus" NOT NULL DEFAULT 'JOINED',
  "linkCode" TEXT NOT NULL,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "qualifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "referrerClientId" TEXT NOT NULL,
  "referredClientId" TEXT NOT NULL,
  "rewardId" TEXT,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "ClientReferral_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudioReferralProgram_studioId_key" ON "StudioReferralProgram" ("studioId");
CREATE UNIQUE INDEX IF NOT EXISTS "ClientReferralLink_code_key" ON "ClientReferralLink" ("code");
CREATE UNIQUE INDEX IF NOT EXISTS "ClientReferralLink_clientId_key" ON "ClientReferralLink" ("clientId");
CREATE INDEX IF NOT EXISTS "ClientReferralLink_studioId_createdAt_idx" ON "ClientReferralLink" ("studioId", "createdAt");
-- One reward per discount code, and one referral per new customer: these stop double counting.
CREATE UNIQUE INDEX IF NOT EXISTS "ClientReferralReward_promotionId_key" ON "ClientReferralReward" ("promotionId");
CREATE INDEX IF NOT EXISTS "ClientReferralReward_studioId_createdAt_idx" ON "ClientReferralReward" ("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "ClientReferralReward_clientId_idx" ON "ClientReferralReward" ("clientId");
CREATE UNIQUE INDEX IF NOT EXISTS "ClientReferral_referredClientId_key" ON "ClientReferral" ("referredClientId");
CREATE INDEX IF NOT EXISTS "ClientReferral_studioId_status_idx" ON "ClientReferral" ("studioId", "status");
CREATE INDEX IF NOT EXISTS "ClientReferral_referrerClientId_status_idx" ON "ClientReferral" ("referrerClientId", "status");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StudioReferralProgram_studioId_fkey') THEN
    ALTER TABLE "StudioReferralProgram"
      ADD CONSTRAINT "StudioReferralProgram_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientReferralLink_clientId_fkey') THEN
    ALTER TABLE "ClientReferralLink"
      ADD CONSTRAINT "ClientReferralLink_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientReferralReward_clientId_fkey') THEN
    ALTER TABLE "ClientReferralReward"
      ADD CONSTRAINT "ClientReferralReward_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientReferralReward_promotionId_fkey') THEN
    ALTER TABLE "ClientReferralReward"
      ADD CONSTRAINT "ClientReferralReward_promotionId_fkey"
      FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientReferral_referrerClientId_fkey') THEN
    ALTER TABLE "ClientReferral"
      ADD CONSTRAINT "ClientReferral_referrerClientId_fkey"
      FOREIGN KEY ("referrerClientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientReferral_referredClientId_fkey') THEN
    ALTER TABLE "ClientReferral"
      ADD CONSTRAINT "ClientReferral_referredClientId_fkey"
      FOREIGN KEY ("referredClientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientReferral_rewardId_fkey') THEN
    ALTER TABLE "ClientReferral"
      ADD CONSTRAINT "ClientReferral_rewardId_fkey"
      FOREIGN KEY ("rewardId") REFERENCES "ClientReferralReward"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE public."StudioReferralProgram" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ClientReferralLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ClientReferralReward" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ClientReferral" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioReferralProgram" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."ClientReferralLink" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."ClientReferralReward" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."ClientReferral" FROM anon, authenticated;
