ALTER TABLE "Studio"
  ADD COLUMN IF NOT EXISTS "nonRefundableCancellationHours" INTEGER NOT NULL DEFAULT 12;

CREATE TABLE IF NOT EXISTS "ClientNote" (
  "id" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "authorUserId" TEXT NOT NULL,
  "authorName" TEXT NOT NULL,
  "authorRole" TEXT NOT NULL,
  "editedAt" TIMESTAMP(3),
  "editedByUserId" TEXT,
  "editedByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  CONSTRAINT "ClientNote_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ClientNote_studioId_fkey'
  ) THEN
    ALTER TABLE "ClientNote"
      ADD CONSTRAINT "ClientNote_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ClientNote_clientId_fkey'
  ) THEN
    ALTER TABLE "ClientNote"
      ADD CONSTRAINT "ClientNote_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "ClientNote_studioId_clientId_createdAt_idx"
  ON "ClientNote"("studioId", "clientId", "createdAt");

CREATE INDEX IF NOT EXISTS "ClientNote_clientId_createdAt_idx"
  ON "ClientNote"("clientId", "createdAt");
