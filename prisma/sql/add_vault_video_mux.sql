-- Vault video compression (2 Nov 2026): a smaller streaming copy of each uploaded vault video,
-- made by Mux. Additive only: five nullable columns and one index on the existing lesson table.
-- Safe to run more than once. Apply BEFORE the matching code is released: the app reads these
-- columns whenever it loads vault videos.

ALTER TABLE "VaultLesson" ADD COLUMN IF NOT EXISTS "muxAssetId" TEXT;
ALTER TABLE "VaultLesson" ADD COLUMN IF NOT EXISTS "muxPlaybackId" TEXT;
ALTER TABLE "VaultLesson" ADD COLUMN IF NOT EXISTS "muxStatus" TEXT;
ALTER TABLE "VaultLesson" ADD COLUMN IF NOT EXISTS "muxSourceUrl" TEXT;
ALTER TABLE "VaultLesson" ADD COLUMN IF NOT EXISTS "muxCheckedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "VaultLesson_muxStatus_idx" ON "VaultLesson"("muxStatus");
