-- Instagram connect (Marketing > Social > Tools & Automation): remembers the id Instagram gives a
-- studio at login next to its professional account id, so Meta's Deauthorize and Data deletion
-- callbacks can find the right connection. Additive only: one new table, nothing else changes.
-- Safe to run twice. The app copes without it (callbacks then match the professional id only).
CREATE TABLE IF NOT EXISTS "InstagramLoginId" (
  "id" TEXT NOT NULL,
  "loginUserId" TEXT NOT NULL,
  "platformUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InstagramLoginId_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "InstagramLoginId_loginUserId_key"
  ON "InstagramLoginId" ("loginUserId");

CREATE INDEX IF NOT EXISTS "InstagramLoginId_platformUserId_idx"
  ON "InstagramLoginId" ("platformUserId");

ALTER TABLE public."InstagramLoginId" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."InstagramLoginId" FROM anon, authenticated;
