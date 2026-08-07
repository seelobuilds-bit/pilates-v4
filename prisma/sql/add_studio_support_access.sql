BEGIN;

SET LOCAL lock_timeout = '5s';

-- This permission is deliberately false for every existing and future user.
-- Grant it only to the named software-owner HQ account after deployment.
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "canImpersonateStudios" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "StudioSupportAccessSession" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "endedAt" TIMESTAMP(3),
  "endedReason" TEXT,
  "actorUserId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "StudioSupportAccessSession_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StudioSupportAccessSession_tokenHash_check" CHECK (char_length("tokenHash") = 64),
  CONSTRAINT "StudioSupportAccessSession_expiry_check" CHECK ("expiresAt" > "startedAt")
);

CREATE TABLE IF NOT EXISTS "StudioSupportAccessEvent" (
  "id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "requestMethod" TEXT,
  "requestPath" TEXT,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "metadataJson" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sessionId" TEXT,
  "actorUserId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "StudioSupportAccessEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudioSupportAccessSession_tokenHash_key"
  ON "StudioSupportAccessSession"("tokenHash");
CREATE INDEX IF NOT EXISTS "StudioSupportAccessSession_actorUserId_endedAt_expiresAt_idx"
  ON "StudioSupportAccessSession"("actorUserId", "endedAt", "expiresAt");
CREATE INDEX IF NOT EXISTS "StudioSupportAccessSession_studioId_startedAt_idx"
  ON "StudioSupportAccessSession"("studioId", "startedAt");
CREATE INDEX IF NOT EXISTS "StudioSupportAccessEvent_sessionId_createdAt_idx"
  ON "StudioSupportAccessEvent"("sessionId", "createdAt");
CREATE INDEX IF NOT EXISTS "StudioSupportAccessEvent_actorUserId_createdAt_idx"
  ON "StudioSupportAccessEvent"("actorUserId", "createdAt");
CREATE INDEX IF NOT EXISTS "StudioSupportAccessEvent_studioId_createdAt_idx"
  ON "StudioSupportAccessEvent"("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "StudioSupportAccessEvent_type_createdAt_idx"
  ON "StudioSupportAccessEvent"("type", "createdAt");

DO $$ BEGIN
  ALTER TABLE "StudioSupportAccessSession"
    ADD CONSTRAINT "StudioSupportAccessSession_tokenHash_check"
    CHECK (char_length("tokenHash") = 64);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StudioSupportAccessSession"
    ADD CONSTRAINT "StudioSupportAccessSession_expiry_check"
    CHECK ("expiresAt" > "startedAt");
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StudioSupportAccessSession"
    ADD CONSTRAINT "StudioSupportAccessSession_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StudioSupportAccessSession"
    ADD CONSTRAINT "StudioSupportAccessSession_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StudioSupportAccessEvent"
    ADD CONSTRAINT "StudioSupportAccessEvent_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "StudioSupportAccessSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StudioSupportAccessEvent"
    ADD CONSTRAINT "StudioSupportAccessEvent_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StudioSupportAccessEvent"
    ADD CONSTRAINT "StudioSupportAccessEvent_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "StudioSupportAccessSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudioSupportAccessEvent" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "StudioSupportAccessSession" FROM anon, authenticated;
REVOKE ALL ON TABLE "StudioSupportAccessEvent" FROM anon, authenticated;

COMMIT;
