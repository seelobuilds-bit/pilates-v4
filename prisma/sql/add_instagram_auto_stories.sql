-- Auto stories (Marketing > Social > Auto stories): the owner's settings and rules, the log of
-- posted stories and the replies they got. Additive only: four new tables, nothing else changes.
-- Safe to run twice. Nothing posts until CURRENT turns on "Auto stories" for a studio on the
-- Features & rules tab AND the owner turns on "Post stories automatically".
CREATE TABLE IF NOT EXISTS "InstagramStorySettings" (
  "id" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "maxPerDay" INTEGER NOT NULL DEFAULT 2,
  "quietStart" TEXT NOT NULL DEFAULT '21:00',
  "quietEnd" TEXT NOT NULL DEFAULT '08:00',
  "callToAction" TEXT NOT NULL DEFAULT 'REPLY',
  "design" TEXT NOT NULL DEFAULT 'BRAND',
  "headline" TEXT NOT NULL DEFAULT 'Spaces available',
  "repliesReadyAt" TIMESTAMP(3),
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InstagramStorySettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "InstagramStoryRule" (
  "id" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "fillBelowPercent" INTEGER NOT NULL,
  "hoursBefore" INTEGER NOT NULL,
  "classTypeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "locationIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InstagramStoryRule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "InstagramStoryPost" (
  "id" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "classSessionId" TEXT NOT NULL,
  "classStartTime" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "ruleId" TEXT,
  "ruleName" TEXT,
  "bookedAtPost" INTEGER NOT NULL,
  "capacityAtPost" INTEGER NOT NULL,
  "design" JSONB NOT NULL,
  "shortCode" TEXT NOT NULL,
  "accountId" TEXT,
  "containerId" TEXT,
  "mediaId" TEXT,
  "errorMessage" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3),
  "postedAt" TIMESTAMP(3),
  "linkOpens" INTEGER NOT NULL DEFAULT 0,
  "replyCount" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InstagramStoryPost_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "InstagramStoryReply" (
  "id" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "platformUserId" TEXT NOT NULL,
  "dmSent" BOOLEAN NOT NULL DEFAULT false,
  "dmError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InstagramStoryReply_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "InstagramStorySettings_studioId_key"
  ON "InstagramStorySettings" ("studioId");

CREATE INDEX IF NOT EXISTS "InstagramStoryRule_studioId_idx"
  ON "InstagramStoryRule" ("studioId");

-- One story per class, ever: this index is what stops a class being posted twice.
CREATE UNIQUE INDEX IF NOT EXISTS "InstagramStoryPost_classSessionId_key"
  ON "InstagramStoryPost" ("classSessionId");

CREATE UNIQUE INDEX IF NOT EXISTS "InstagramStoryPost_shortCode_key"
  ON "InstagramStoryPost" ("shortCode");

CREATE INDEX IF NOT EXISTS "InstagramStoryPost_studioId_createdAt_idx"
  ON "InstagramStoryPost" ("studioId", "createdAt");

CREATE INDEX IF NOT EXISTS "InstagramStoryPost_mediaId_idx"
  ON "InstagramStoryPost" ("mediaId");

CREATE INDEX IF NOT EXISTS "InstagramStoryPost_status_nextAttemptAt_idx"
  ON "InstagramStoryPost" ("status", "nextAttemptAt");

CREATE UNIQUE INDEX IF NOT EXISTS "InstagramStoryReply_postId_platformUserId_key"
  ON "InstagramStoryReply" ("postId", "platformUserId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InstagramStoryReply_postId_fkey') THEN
    ALTER TABLE "InstagramStoryReply"
      ADD CONSTRAINT "InstagramStoryReply_postId_fkey"
      FOREIGN KEY ("postId") REFERENCES "InstagramStoryPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE public."InstagramStorySettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."InstagramStoryRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."InstagramStoryPost" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."InstagramStoryReply" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."InstagramStorySettings" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."InstagramStoryRule" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."InstagramStoryPost" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."InstagramStoryReply" FROM anon, authenticated;
