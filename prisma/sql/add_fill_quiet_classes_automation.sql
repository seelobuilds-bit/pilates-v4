-- "Fill quiet classes" automation (balance push, 29 November 2026). Safe to run more than once.
--   * A new automation trigger: an upcoming class is running low, so its regulars are emailed.
--   * One settings column on Automation (window, quiet rule, regulars rule, cool-down, cap).
--   * An index so "who was already emailed about this class" is a quick lookup.
-- Additive only: the column is nullable, nothing existing changes, and every studio's
-- "marketing.fillQuietClasses" switch is off until CURRENT turns it on. Apply BEFORE the
-- release: the app reads Automation."fillClassSettings" on every automation query.
-- Run with psql -f: ADD VALUE and CREATE INDEX CONCURRENTLY can't run inside a transaction block.

ALTER TYPE "AutomationTrigger" ADD VALUE IF NOT EXISTS 'FILL_QUIET_CLASSES';

ALTER TABLE "Automation"
  ADD COLUMN IF NOT EXISTS "fillClassSettings" JSONB;

CREATE INDEX CONCURRENTLY IF NOT EXISTS "AutomationJob_classSessionId_trigger_idx"
  ON "AutomationJob"("classSessionId", "trigger");
