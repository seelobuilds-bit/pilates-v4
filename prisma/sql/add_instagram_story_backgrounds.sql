-- Auto stories: studio photos as story backgrounds (Marketing > Social > Auto stories > Background).
-- Additive only: two new tables, nothing else changes. Safe to run twice. Until this has run the
-- app keeps drawing the plain background and the photo section says a database update is needed.
-- Run after add_instagram_auto_stories.sql.
CREATE TABLE IF NOT EXISTS "InstagramStoryBackgroundSettings" (
  "id" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'PLAIN',
  "defaultPhotoId" TEXT,
  "rotate" BOOLEAN NOT NULL DEFAULT false,
  "overlay" TEXT NOT NULL DEFAULT 'DARK',
  "rotationCursor" INTEGER NOT NULL DEFAULT 0,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InstagramStoryBackgroundSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "InstagramStoryBackgroundPhoto" (
  "id" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "storagePath" TEXT NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "bytes" INTEGER NOT NULL,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InstagramStoryBackgroundPhoto_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "InstagramStoryBackgroundSettings_studioId_key"
  ON "InstagramStoryBackgroundSettings" ("studioId");

CREATE INDEX IF NOT EXISTS "InstagramStoryBackgroundPhoto_studioId_createdAt_idx"
  ON "InstagramStoryBackgroundPhoto" ("studioId", "createdAt");

ALTER TABLE public."InstagramStoryBackgroundSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."InstagramStoryBackgroundPhoto" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."InstagramStoryBackgroundSettings" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."InstagramStoryBackgroundPhoto" FROM anon, authenticated;
