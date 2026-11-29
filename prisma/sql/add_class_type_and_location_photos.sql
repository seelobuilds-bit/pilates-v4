-- Photos for class types and studio locations on the booking pages (booking-branding, 29 Nov 2026).
-- Additive only: two empty, optional columns. Nothing reads them until a studio's
-- "Studio's own look on booking pages" switch (booking.studioBranding) is on.
-- Run on staging (and on live BEFORE the code that reads them is deployed):
--   psql "$DATABASE_URL" -f prisma/sql/add_class_type_and_location_photos.sql

ALTER TABLE "ClassType" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;
ALTER TABLE "Location" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;
