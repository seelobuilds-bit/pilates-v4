CREATE TABLE IF NOT EXISTS "StudioReportFreshness" (
  "studioId" TEXT PRIMARY KEY,
  "version" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "StudioReportSnapshot"
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "StudioReportSnapshot_studioId_version_idx"
  ON "StudioReportSnapshot" ("studioId", "version");
