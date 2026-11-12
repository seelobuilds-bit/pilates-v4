-- Refer a friend's extra reward (Marketing > Offers > Refer a friend > More options): the first time
-- a friend who has counted buys one of the studio's class packs or a membership, the member gets one
-- more reward on top of the normal one. This table records that extra reward, one row per friend
-- ever (the unique "referralId" is what stops a second one, even when two timer runs overlap).
-- Additive only: one new table, nothing else changes. Needs prisma/sql/add_refer_a_friend.sql
-- first. Safe to run twice. Until this has run the code treats extra rewards as off: every member
-- keeps getting exactly the normal reward, with no errors.

CREATE TABLE IF NOT EXISTS "ClientReferralExtraReward" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "referralId" TEXT NOT NULL,
  "rewardId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "ClientReferralExtraReward_pkey" PRIMARY KEY ("id")
);

-- One extra reward per friend, ever.
CREATE UNIQUE INDEX IF NOT EXISTS "ClientReferralExtraReward_referralId_key" ON "ClientReferralExtraReward" ("referralId");
CREATE UNIQUE INDEX IF NOT EXISTS "ClientReferralExtraReward_rewardId_key" ON "ClientReferralExtraReward" ("rewardId");
CREATE INDEX IF NOT EXISTS "ClientReferralExtraReward_studioId_createdAt_idx" ON "ClientReferralExtraReward" ("studioId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientReferralExtraReward_referralId_fkey') THEN
    ALTER TABLE "ClientReferralExtraReward"
      ADD CONSTRAINT "ClientReferralExtraReward_referralId_fkey"
      FOREIGN KEY ("referralId") REFERENCES "ClientReferral"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientReferralExtraReward_rewardId_fkey') THEN
    ALTER TABLE "ClientReferralExtraReward"
      ADD CONSTRAINT "ClientReferralExtraReward_rewardId_fkey"
      FOREIGN KEY ("rewardId") REFERENCES "ClientReferralReward"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE public."ClientReferralExtraReward" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."ClientReferralExtraReward" FROM anon, authenticated;
