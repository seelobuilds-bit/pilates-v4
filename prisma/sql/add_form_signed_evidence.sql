ALTER TABLE "ClientFormRequest"
  ADD COLUMN IF NOT EXISTS "signedEvidenceHash" TEXT,
  ADD COLUMN IF NOT EXISTS "signedEvidenceJson" JSONB,
  ADD COLUMN IF NOT EXISTS "signedCopyGeneratedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "ClientFormRequest_signedEvidenceHash_idx"
  ON "ClientFormRequest"("signedEvidenceHash");
