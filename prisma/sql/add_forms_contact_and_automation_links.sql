ALTER TABLE "ClientFormTemplate"
  ADD COLUMN IF NOT EXISTS "contactName" TEXT,
  ADD COLUMN IF NOT EXISTS "contactEmail" TEXT,
  ADD COLUMN IF NOT EXISTS "contactPhone" TEXT;

ALTER TABLE "Automation"
  ADD COLUMN IF NOT EXISTS "formTemplateId" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'Automation_formTemplateId_fkey'
  ) THEN
    ALTER TABLE "Automation"
      ADD CONSTRAINT "Automation_formTemplateId_fkey"
      FOREIGN KEY ("formTemplateId") REFERENCES "ClientFormTemplate"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Automation_formTemplateId_idx" ON "Automation"("formTemplateId");
