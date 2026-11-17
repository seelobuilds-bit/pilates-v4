-- App notifications (Marketing > App notifications): a studio owner writes a short announcement and
-- it is sent to the phones of members who have the studio's app. This table keeps what was sent,
-- when, by whom, and how many phones it reached. Additive only: one new table, nothing else
-- changes. Safe to run twice. Until this has run the page says it needs a database update and
-- nothing can be sent; every other notification (messages, bookings) works as before.

CREATE TABLE IF NOT EXISTS "StudioAnnouncement" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "attempted" INTEGER NOT NULL DEFAULT 0,
  "sent" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "StudioAnnouncement_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "StudioAnnouncement_studioId_createdAt_idx" ON "StudioAnnouncement" ("studioId", "createdAt");

ALTER TABLE public."StudioAnnouncement" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioAnnouncement" FROM anon, authenticated;
