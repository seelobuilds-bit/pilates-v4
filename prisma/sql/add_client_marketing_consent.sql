ALTER TABLE "Client"
ADD COLUMN IF NOT EXISTS "marketingEmailOptIn" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Client"
ADD COLUMN IF NOT EXISTS "marketingSmsOptIn" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Client"
ADD COLUMN IF NOT EXISTS "marketingConsentSource" TEXT;

ALTER TABLE "Client"
ADD COLUMN IF NOT EXISTS "marketingConsentUpdatedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Client_studioId_marketingEmailOptIn_isActive_idx"
  ON "Client"("studioId", "marketingEmailOptIn", "isActive");

CREATE INDEX IF NOT EXISTS "Client_studioId_marketingSmsOptIn_isActive_idx"
  ON "Client"("studioId", "marketingSmsOptIn", "isActive");
