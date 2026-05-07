ALTER TABLE "Product"
ADD COLUMN IF NOT EXISTS "createdByStudioId" TEXT;

ALTER TABLE "StudioProduct"
ADD COLUMN IF NOT EXISTS "showOnBookingEmbed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "bookingEmbedLabel" TEXT;

CREATE INDEX IF NOT EXISTS "Product_createdByStudioId_idx" ON "Product"("createdByStudioId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'Product_createdByStudioId_fkey'
  ) THEN
    ALTER TABLE "Product"
    ADD CONSTRAINT "Product_createdByStudioId_fkey"
    FOREIGN KEY ("createdByStudioId") REFERENCES "Studio"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
