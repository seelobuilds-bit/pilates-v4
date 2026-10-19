-- Shared limit on wrong passwords (staff website login, member booking-page login, app login).
-- One row per email (hashed) and per internet address, counting wrong passwords in a 15-minute
-- window. Additive only: one new table, nothing else changes. Safe to run twice. The app keeps
-- working without it: logins just aren't limited until it exists.
CREATE TABLE IF NOT EXISTS "LoginAttemptBucket" (
  "key" TEXT NOT NULL,
  "failures" INTEGER NOT NULL DEFAULT 0,
  "resetAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LoginAttemptBucket_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "LoginAttemptBucket_resetAt_idx" ON "LoginAttemptBucket"("resetAt");

ALTER TABLE public."LoginAttemptBucket" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."LoginAttemptBucket" FROM anon, authenticated;
