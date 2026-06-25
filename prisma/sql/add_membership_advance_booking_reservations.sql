ALTER TABLE "Booking"
  ADD COLUMN IF NOT EXISTS "membershipCreditPlanId" TEXT,
  ADD COLUMN IF NOT EXISTS "membershipCreditStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "membershipCreditIntervalStart" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "membershipCreditIntervalEnd" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Booking_membershipCreditPlanId_membershipCreditStatus_idx"
  ON "Booking"("membershipCreditPlanId", "membershipCreditStatus");
