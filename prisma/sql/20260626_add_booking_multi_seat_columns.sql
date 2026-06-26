ALTER TABLE "Booking"
  ADD COLUMN IF NOT EXISTS "bookingGroupId" TEXT,
  ADD COLUMN IF NOT EXISTS "seatNumber" INTEGER,
  ADD COLUMN IF NOT EXISTS "attendeeName" TEXT,
  ADD COLUMN IF NOT EXISTS "attendeeEmail" TEXT,
  ADD COLUMN IF NOT EXISTS "isPrimarySeat" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS "Booking_bookingGroupId_idx" ON "Booking"("bookingGroupId");
