ALTER TABLE "Client"
  ADD COLUMN IF NOT EXISTS "isGuest" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Booking"
  ADD COLUMN IF NOT EXISTS "bookingGroupId" TEXT,
  ADD COLUMN IF NOT EXISTS "seatNumber" INTEGER,
  ADD COLUMN IF NOT EXISTS "attendeeName" TEXT,
  ADD COLUMN IF NOT EXISTS "attendeeEmail" TEXT,
  ADD COLUMN IF NOT EXISTS "isPrimarySeat" BOOLEAN NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'PaymentCollectionMethod'
      AND e.enumlabel = 'EXTERNAL'
  ) THEN
    ALTER TYPE "PaymentCollectionMethod" ADD VALUE 'EXTERNAL';
  END IF;
END $$;

DROP INDEX IF EXISTS "Booking_clientId_classSessionId_key";

CREATE INDEX IF NOT EXISTS "Booking_clientId_classSessionId_status_idx"
  ON "Booking"("clientId", "classSessionId", "status");

CREATE INDEX IF NOT EXISTS "Booking_bookingGroupId_idx"
  ON "Booking"("bookingGroupId");
