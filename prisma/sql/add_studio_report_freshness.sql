CREATE TABLE IF NOT EXISTS "StudioReportFreshness" (
  "studioId" TEXT PRIMARY KEY,
  "version" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "StudioReportSnapshot"
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "StudioReportSnapshot_studioId_version_idx"
  ON "StudioReportSnapshot" ("studioId", "version");

ALTER TABLE public."StudioReportFreshness" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StudioReportSnapshot" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioReportFreshness" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."StudioReportSnapshot" FROM anon, authenticated;
