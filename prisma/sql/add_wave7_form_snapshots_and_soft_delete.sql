ALTER TABLE "ClientFormTemplate"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "ClientFormRequest"
  ADD COLUMN IF NOT EXISTS "snapshotTitle" TEXT,
  ADD COLUMN IF NOT EXISTS "snapshotDescription" TEXT,
  ADD COLUMN IF NOT EXISTS "snapshotContent" TEXT,
  ADD COLUMN IF NOT EXISTS "snapshotContactName" TEXT,
  ADD COLUMN IF NOT EXISTS "snapshotContactEmail" TEXT,
  ADD COLUMN IF NOT EXISTS "snapshotContactPhone" TEXT,
  ADD COLUMN IF NOT EXISTS "snapshotType" "ClientFormType",
  ADD COLUMN IF NOT EXISTS "snapshotStatus" "ClientFormStatus" DEFAULT 'PUBLISHED',
  ADD COLUMN IF NOT EXISTS "snapshotIsRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "snapshotProfileVisible" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "snapshotSchemaJson" JSONB,
  ADD COLUMN IF NOT EXISTS "recipientEmail" TEXT,
  ADD COLUMN IF NOT EXISTS "recipientPhone" TEXT,
  ADD COLUMN IF NOT EXISTS "sentFromEmail" TEXT,
  ADD COLUMN IF NOT EXISTS "openedIpAddress" TEXT,
  ADD COLUMN IF NOT EXISTS "openedUserAgent" TEXT,
  ADD COLUMN IF NOT EXISTS "signedIpAddress" TEXT,
  ADD COLUMN IF NOT EXISTS "signedUserAgent" TEXT;

UPDATE "ClientFormRequest" req
SET
  "snapshotTitle" = COALESCE(req."snapshotTitle", tpl."title"),
  "snapshotDescription" = COALESCE(req."snapshotDescription", tpl."description"),
  "snapshotContent" = COALESCE(req."snapshotContent", tpl."content"),
  "snapshotContactName" = COALESCE(req."snapshotContactName", tpl."contactName"),
  "snapshotContactEmail" = COALESCE(req."snapshotContactEmail", tpl."contactEmail"),
  "snapshotContactPhone" = COALESCE(req."snapshotContactPhone", tpl."contactPhone"),
  "snapshotType" = COALESCE(req."snapshotType", tpl."type"),
  "snapshotStatus" = COALESCE(req."snapshotStatus", tpl."status"),
  "snapshotIsRequired" = COALESCE(req."snapshotIsRequired", tpl."isRequired"),
  "snapshotProfileVisible" = COALESCE(req."snapshotProfileVisible", tpl."profileVisible"),
  "snapshotSchemaJson" = COALESCE(req."snapshotSchemaJson", tpl."schemaJson")
FROM "ClientFormTemplate" tpl
WHERE req."templateId" = tpl."id";

ALTER TABLE "ClientFormRequest"
  ALTER COLUMN "snapshotTitle" SET NOT NULL,
  ALTER COLUMN "snapshotType" SET NOT NULL,
  ALTER COLUMN "snapshotSchemaJson" SET NOT NULL;

CREATE INDEX IF NOT EXISTS "ClientFormTemplate_studioId_deletedAt_idx" ON "ClientFormTemplate"("studioId", "deletedAt");
