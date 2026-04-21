ALTER TABLE "StudioAppConfig"
ADD COLUMN IF NOT EXISTS "featureVisibilityConfig" JSONB;
