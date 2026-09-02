-- Additive production safety migration. Run only with explicit production
-- database mutation authority after confirming no existing attemptNumber > 3.
-- The 1 Sep 2026 read-only audit found zero MembershipBillingAttempt rows.
BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "MembershipBillingAttempt"
    WHERE "attemptNumber" > 3
  ) THEN
    RAISE EXCEPTION 'Cannot tighten membership billing attempt cap while attemptNumber > 3 rows exist';
  END IF;
END $$;

ALTER TABLE "MembershipBillingAttempt"
  DROP CONSTRAINT IF EXISTS "MembershipBillingAttempt_attemptNumber_check";

ALTER TABLE "MembershipBillingAttempt"
  ADD CONSTRAINT "MembershipBillingAttempt_attemptNumber_check"
  CHECK ("attemptNumber" BETWEEN 1 AND 3);

COMMIT;
