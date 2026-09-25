-- Per-studio feature switches and rules (CURRENT admin > Studios > Features & rules).
-- Additive only: one new table. The app treats a missing table as "every switch at its default",
-- so this can be applied before or after the code is released.
CREATE TABLE IF NOT EXISTS "StudioFeatureSetting" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "StudioFeatureSetting_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudioFeatureSetting_studioId_key_key"
  ON "StudioFeatureSetting" ("studioId", "key");

CREATE INDEX IF NOT EXISTS "StudioFeatureSetting_studioId_idx"
  ON "StudioFeatureSetting" ("studioId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StudioFeatureSetting_studioId_fkey') THEN
    ALTER TABLE "StudioFeatureSetting"
      ADD CONSTRAINT "StudioFeatureSetting_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE public."StudioFeatureSetting" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioFeatureSetting" FROM anon, authenticated;
