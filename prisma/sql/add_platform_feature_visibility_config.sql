ALTER TABLE "PlatformSetting"
ADD COLUMN IF NOT EXISTS "featureVisibilityConfig" JSONB;
