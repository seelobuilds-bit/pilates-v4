-- Append-only legal evidence audit events for sent/opened/signed/exported client forms.
-- Apply after add_wave6_7_forms_and_client_purchases.sql and add_form_signed_evidence.sql.

CREATE TABLE IF NOT EXISTS "ClientFormAuditEvent" (
  "id" TEXT PRIMARY KEY,
  "type" TEXT NOT NULL,
  "metadataJson" JSONB,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT,
  "templateId" TEXT,
  "requestId" TEXT NOT NULL,
  "actorUserId" TEXT
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientFormAuditEvent_studioId_fkey'
  ) THEN
    ALTER TABLE "ClientFormAuditEvent"
      ADD CONSTRAINT "ClientFormAuditEvent_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientFormAuditEvent_clientId_fkey'
  ) THEN
    ALTER TABLE "ClientFormAuditEvent"
      ADD CONSTRAINT "ClientFormAuditEvent_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientFormAuditEvent_templateId_fkey'
  ) THEN
    ALTER TABLE "ClientFormAuditEvent"
      ADD CONSTRAINT "ClientFormAuditEvent_templateId_fkey"
      FOREIGN KEY ("templateId") REFERENCES "ClientFormTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientFormAuditEvent_requestId_fkey'
  ) THEN
    ALTER TABLE "ClientFormAuditEvent"
      ADD CONSTRAINT "ClientFormAuditEvent_requestId_fkey"
      FOREIGN KEY ("requestId") REFERENCES "ClientFormRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ClientFormAuditEvent_actorUserId_fkey'
  ) THEN
    ALTER TABLE "ClientFormAuditEvent"
      ADD CONSTRAINT "ClientFormAuditEvent_actorUserId_fkey"
      FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "ClientFormAuditEvent_studioId_createdAt_idx"
  ON "ClientFormAuditEvent"("studioId", "createdAt");

CREATE INDEX IF NOT EXISTS "ClientFormAuditEvent_clientId_createdAt_idx"
  ON "ClientFormAuditEvent"("clientId", "createdAt");

CREATE INDEX IF NOT EXISTS "ClientFormAuditEvent_templateId_createdAt_idx"
  ON "ClientFormAuditEvent"("templateId", "createdAt");

CREATE INDEX IF NOT EXISTS "ClientFormAuditEvent_requestId_createdAt_idx"
  ON "ClientFormAuditEvent"("requestId", "createdAt");

CREATE INDEX IF NOT EXISTS "ClientFormAuditEvent_actorUserId_createdAt_idx"
  ON "ClientFormAuditEvent"("actorUserId", "createdAt");

ALTER TABLE "ClientFormAuditEvent" ENABLE ROW LEVEL SECURITY;
