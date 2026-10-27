-- Auto stories with several classes (Marketing > Social > Auto stories). Run after
-- add_instagram_auto_stories.sql. Safe to run twice. Nothing posts because of this file: stories
-- still need CURRENT's "Auto stories" switch and Instagram connected.
--
-- 1. The owner's setting for how many quiet classes share one automatic story (1 = as before).
-- 2. Every class in a story (the existing classSessionId column keeps the soonest one), whether
--    the owner's rules posted it or the owner picked the classes, and who did.
-- 3. A class may now appear in more than one story when the owner picks it again, so the unique
--    index on classSessionId becomes a plain one. The rules still post each class once at most;
--    the app checks that under a per-studio lock.
ALTER TABLE "InstagramStorySettings" ADD COLUMN IF NOT EXISTS "classesPerStory" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "InstagramStoryPost" ADD COLUMN IF NOT EXISTS "classSessionIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "InstagramStoryPost" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'RULE';
ALTER TABLE "InstagramStoryPost" ADD COLUMN IF NOT EXISTS "createdById" TEXT;

-- Stories posted before this file each had one class.
UPDATE "InstagramStoryPost" SET "classSessionIds" = ARRAY["classSessionId"] WHERE cardinality("classSessionIds") = 0;

CREATE INDEX IF NOT EXISTS "InstagramStoryPost_classSessionId_idx"
  ON "InstagramStoryPost" ("classSessionId");
DROP INDEX IF EXISTS "InstagramStoryPost_classSessionId_key";
