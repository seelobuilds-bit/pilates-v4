-- Vault video folders (26 Oct 2026): how much of each video each member has watched.
-- Additive only: one new column with a default on the existing progress table, plus an index
-- for the owner's Watching view. Safe to run more than once. Apply BEFORE the matching code
-- is released: the app reads "VaultProgress"."watchedPercent" whenever it loads vault progress.

ALTER TABLE "VaultProgress" ADD COLUMN IF NOT EXISTS "watchedPercent" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "VaultProgress_lessonId_idx" ON "VaultProgress"("lessonId");
