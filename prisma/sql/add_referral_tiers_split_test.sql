-- Refer a friend extras (Marketing > Offers > Refer a friend): bigger rewards when the friend buys
-- a class pack or membership, and a split test of two reward set-ups (Version A and Version B).
-- Additive only: two new tables, nothing else changes. Needs prisma/sql/add_refer_a_friend.sql
-- first. Safe to run twice. Until a studio turns on bigger rewards or starts a test, every studio
-- keeps exactly the reward it has today; the code also works before this file has run.

CREATE TABLE IF NOT EXISTS "StudioReferralRewardOptions" (
  "id" TEXT NOT NULL,
  "baseFreeClasses" INTEGER NOT NULL DEFAULT 1,
  "tiers" JSONB,
  "versionB" JSONB,
  "splitTestActive" BOOLEAN NOT NULL DEFAULT false,
  "splitTestStartedAt" TIMESTAMP(3),
  "splitTestEndedAt" TIMESTAMP(3),
  "splitTestWinner" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "StudioReferralRewardOptions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ClientReferralVersion" (
  "id" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "testStartedAt" TIMESTAMP(3) NOT NULL,
  "opens" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "linkId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "ClientReferralVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudioReferralRewardOptions_studioId_key" ON "StudioReferralRewardOptions" ("studioId");
-- One version per member's link.
CREATE UNIQUE INDEX IF NOT EXISTS "ClientReferralVersion_linkId_key" ON "ClientReferralVersion" ("linkId");
CREATE INDEX IF NOT EXISTS "ClientReferralVersion_studioId_testStartedAt_version_idx" ON "ClientReferralVersion" ("studioId", "testStartedAt", "version");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StudioReferralRewardOptions_studioId_fkey') THEN
    ALTER TABLE "StudioReferralRewardOptions"
      ADD CONSTRAINT "StudioReferralRewardOptions_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientReferralVersion_linkId_fkey') THEN
    ALTER TABLE "ClientReferralVersion"
      ADD CONSTRAINT "ClientReferralVersion_linkId_fkey"
      FOREIGN KEY ("linkId") REFERENCES "ClientReferralLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE public."StudioReferralRewardOptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ClientReferralVersion" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioReferralRewardOptions" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."ClientReferralVersion" FROM anon, authenticated;
