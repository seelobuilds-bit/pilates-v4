ALTER TABLE "ClientFormSubmission"
  ADD COLUMN IF NOT EXISTS "requestId" TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'ClientFormSubmission_clientId_templateId_key'
  ) THEN
    DROP INDEX "ClientFormSubmission_clientId_templateId_key";
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "ClientFormSubmission_clientId_templateId_idx"
  ON "ClientFormSubmission"("clientId", "templateId");

CREATE UNIQUE INDEX IF NOT EXISTS "ClientFormSubmission_requestId_key"
  ON "ClientFormSubmission"("requestId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ClientFormSubmission_requestId_fkey'
  ) THEN
    ALTER TABLE "ClientFormSubmission"
      ADD CONSTRAINT "ClientFormSubmission_requestId_fkey"
      FOREIGN KEY ("requestId") REFERENCES "ClientFormRequest"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

WITH ranked_requests AS (
  SELECT
    submission.id AS "submissionId",
    request.id AS "requestId",
    ROW_NUMBER() OVER (
      PARTITION BY submission.id
      ORDER BY
        CASE WHEN request.status = 'COMPLETED' THEN 0 ELSE 1 END,
        request."completedAt" DESC NULLS LAST,
        request."createdAt" DESC
    ) AS rank
  FROM "ClientFormSubmission" submission
  JOIN "ClientFormRequest" request
    ON request."studioId" = submission."studioId"
   AND request."clientId" = submission."clientId"
   AND request."templateId" = submission."templateId"
  WHERE submission."requestId" IS NULL
)
UPDATE "ClientFormSubmission" submission
SET "requestId" = ranked_requests."requestId"
FROM ranked_requests
WHERE submission.id = ranked_requests."submissionId"
  AND ranked_requests.rank = 1
  AND NOT EXISTS (
    SELECT 1
    FROM "ClientFormSubmission" existing
    WHERE existing."requestId" = ranked_requests."requestId"
      AND existing.id <> submission.id
  );
