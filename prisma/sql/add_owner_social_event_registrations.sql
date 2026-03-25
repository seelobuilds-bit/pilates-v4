ALTER TABLE "SocialEventRegistration"
  ALTER COLUMN "teacherId" DROP NOT NULL;

ALTER TABLE "SocialEventRegistration"
  ADD COLUMN IF NOT EXISTS "userId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "SocialEventRegistration_moduleId_userId_key"
  ON "SocialEventRegistration" ("moduleId", "userId");

CREATE INDEX IF NOT EXISTS "SocialEventRegistration_teacherId_createdAt_idx"
  ON "SocialEventRegistration" ("teacherId", "createdAt");

CREATE INDEX IF NOT EXISTS "SocialEventRegistration_userId_createdAt_idx"
  ON "SocialEventRegistration" ("userId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'SocialEventRegistration_userId_fkey'
  ) THEN
    ALTER TABLE "SocialEventRegistration"
      ADD CONSTRAINT "SocialEventRegistration_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
