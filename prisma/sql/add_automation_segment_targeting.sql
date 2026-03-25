ALTER TABLE "Automation"
  ADD COLUMN IF NOT EXISTS "segmentId" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'Automation_segmentId_fkey'
  ) THEN
    ALTER TABLE "Automation"
      ADD CONSTRAINT "Automation_segmentId_fkey"
      FOREIGN KEY ("segmentId") REFERENCES "Segment"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Automation_segmentId_idx" ON "Automation"("segmentId");
