CREATE TABLE IF NOT EXISTS "StudioReportSnapshot" (
  "cacheKey" TEXT PRIMARY KEY,
  "studioId" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "StudioReportSnapshot_studioId_expiresAt_idx"
  ON "StudioReportSnapshot" ("studioId", "expiresAt");

ALTER TABLE public."StudioReportSnapshot" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioReportSnapshot" FROM anon, authenticated;
