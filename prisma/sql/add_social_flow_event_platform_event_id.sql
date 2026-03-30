ALTER TABLE "SocialMediaFlowEvent"
ADD COLUMN IF NOT EXISTS "platformEventId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "SocialMediaFlowEvent_platformEventId_key"
ON "SocialMediaFlowEvent" ("platformEventId")
WHERE "platformEventId" IS NOT NULL;
