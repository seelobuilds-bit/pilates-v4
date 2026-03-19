ALTER TABLE "public"."StudioAppConfig"
ADD COLUMN IF NOT EXISTS "bookingFlowConfig" JSONB;

ALTER TABLE "public"."ClassType"
ADD COLUMN IF NOT EXISTS "bookingFlowConfig" JSONB;
