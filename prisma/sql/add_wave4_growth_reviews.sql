ALTER TYPE "AutomationTrigger" ADD VALUE IF NOT EXISTS 'REVIEW_REQUEST';

DO $$
BEGIN
  CREATE TYPE "TeacherReviewStatus" AS ENUM ('REQUESTED', 'SUBMITTED', 'APPROVED', 'REJECTED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "StudioAppConfig"
ADD COLUMN IF NOT EXISTS "reviewAutoPublishMinRating" INTEGER NOT NULL DEFAULT 5;

ALTER TABLE "Automation"
ADD COLUMN IF NOT EXISTS "reviewRequestFrequency" INTEGER;

CREATE TABLE IF NOT EXISTS "TeacherReview" (
  "id" TEXT NOT NULL,
  "reviewToken" TEXT NOT NULL,
  "status" "TeacherReviewStatus" NOT NULL DEFAULT 'REQUESTED',
  "rating" INTEGER,
  "comment" TEXT,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "submittedAt" TIMESTAMP(3),
  "approvedAt" TIMESTAMP(3),
  "rejectedAt" TIMESTAMP(3),
  "publishedAt" TIMESTAMP(3),
  "approvedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "teacherId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "classSessionId" TEXT NOT NULL,
  "bookingId" TEXT NOT NULL,

  CONSTRAINT "TeacherReview_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TeacherReview_reviewToken_key" ON "TeacherReview"("reviewToken");
CREATE UNIQUE INDEX IF NOT EXISTS "TeacherReview_bookingId_key" ON "TeacherReview"("bookingId");
CREATE INDEX IF NOT EXISTS "TeacherReview_studioId_teacherId_status_idx" ON "TeacherReview"("studioId", "teacherId", "status");
CREATE INDEX IF NOT EXISTS "TeacherReview_teacherId_publishedAt_idx" ON "TeacherReview"("teacherId", "publishedAt");
CREATE INDEX IF NOT EXISTS "TeacherReview_clientId_requestedAt_idx" ON "TeacherReview"("clientId", "requestedAt");

DO $$
BEGIN
  ALTER TABLE "TeacherReview"
    ADD CONSTRAINT "TeacherReview_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "TeacherReview"
    ADD CONSTRAINT "TeacherReview_teacherId_fkey"
    FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "TeacherReview"
    ADD CONSTRAINT "TeacherReview_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "TeacherReview"
    ADD CONSTRAINT "TeacherReview_classSessionId_fkey"
    FOREIGN KEY ("classSessionId") REFERENCES "ClassSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "TeacherReview"
    ADD CONSTRAINT "TeacherReview_bookingId_fkey"
    FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "TeacherReview"
    ADD CONSTRAINT "TeacherReview_approvedByUserId_fkey"
    FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "SocialTrainingModuleComment" (
  "id" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "authorName" TEXT NOT NULL,
  "authorRole" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "moduleId" TEXT NOT NULL,
  "teacherId" TEXT,
  "userId" TEXT,

  CONSTRAINT "SocialTrainingModuleComment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SocialTrainingModuleComment_studioId_moduleId_createdAt_idx"
  ON "SocialTrainingModuleComment"("studioId", "moduleId", "createdAt");
CREATE INDEX IF NOT EXISTS "SocialTrainingModuleComment_teacherId_createdAt_idx"
  ON "SocialTrainingModuleComment"("teacherId", "createdAt");
CREATE INDEX IF NOT EXISTS "SocialTrainingModuleComment_userId_createdAt_idx"
  ON "SocialTrainingModuleComment"("userId", "createdAt");

DO $$
BEGIN
  ALTER TABLE "SocialTrainingModuleComment"
    ADD CONSTRAINT "SocialTrainingModuleComment_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "SocialTrainingModuleComment"
    ADD CONSTRAINT "SocialTrainingModuleComment_moduleId_fkey"
    FOREIGN KEY ("moduleId") REFERENCES "SocialTrainingModule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "SocialTrainingModuleComment"
    ADD CONSTRAINT "SocialTrainingModuleComment_teacherId_fkey"
    FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "SocialTrainingModuleComment"
    ADD CONSTRAINT "SocialTrainingModuleComment_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
