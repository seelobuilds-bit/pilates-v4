ALTER TABLE "PlatformSetting"
ADD COLUMN IF NOT EXISTS "demoFeatureVisibilityConfig" JSONB;
