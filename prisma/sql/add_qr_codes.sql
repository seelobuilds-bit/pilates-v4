-- QR codes for leaflets, posters and events (Marketing > Offers > QR codes): the codes, each scan,
-- and the customers who signed up after scanning. Additive only: one enum and three new tables,
-- nothing else changes. Safe to run twice. Nothing shows until CURRENT turns on "QR codes" for a
-- studio on the Features & rules tab.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'QrCodeDestination') THEN
    CREATE TYPE "QrCodeDestination" AS ENUM ('BOOKING_PAGE', 'EVENT', 'SPECIAL_OFFER', 'APP_DOWNLOAD');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "QrCode" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "shortCode" TEXT NOT NULL,
  "destination" "QrCodeDestination" NOT NULL DEFAULT 'BOOKING_PAGE',
  "locationId" TEXT,
  "classSessionId" TEXT,
  "specialOfferId" TEXT,
  "promotionId" TEXT,
  "emailCodeOnSignup" BOOLEAN NOT NULL DEFAULT true,
  "iosAppUrl" TEXT,
  "androidAppUrl" TEXT,
  "pausedAt" TIMESTAMP(3),
  "archivedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "QrCode_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "QrCodeScan" (
  "id" TEXT NOT NULL,
  "visitorId" TEXT,
  "device" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "qrCodeId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "QrCodeScan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "QrCodeSignup" (
  "id" TEXT NOT NULL,
  "codeEmailedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "qrCodeId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  CONSTRAINT "QrCodeSignup_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "QrCode_shortCode_key" ON "QrCode" ("shortCode");
CREATE INDEX IF NOT EXISTS "QrCode_studioId_createdAt_idx" ON "QrCode" ("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "QrCodeScan_qrCodeId_createdAt_idx" ON "QrCodeScan" ("qrCodeId", "createdAt");
CREATE INDEX IF NOT EXISTS "QrCodeScan_studioId_createdAt_idx" ON "QrCodeScan" ("studioId", "createdAt");
-- One QR code per customer: this index is what stops a sign-up being counted twice.
CREATE UNIQUE INDEX IF NOT EXISTS "QrCodeSignup_clientId_key" ON "QrCodeSignup" ("clientId");
CREATE INDEX IF NOT EXISTS "QrCodeSignup_qrCodeId_createdAt_idx" ON "QrCodeSignup" ("qrCodeId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'QrCode_studioId_fkey') THEN
    ALTER TABLE "QrCode"
      ADD CONSTRAINT "QrCode_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'QrCodeScan_qrCodeId_fkey') THEN
    ALTER TABLE "QrCodeScan"
      ADD CONSTRAINT "QrCodeScan_qrCodeId_fkey"
      FOREIGN KEY ("qrCodeId") REFERENCES "QrCode"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'QrCodeSignup_qrCodeId_fkey') THEN
    ALTER TABLE "QrCodeSignup"
      ADD CONSTRAINT "QrCodeSignup_qrCodeId_fkey"
      FOREIGN KEY ("qrCodeId") REFERENCES "QrCode"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'QrCodeSignup_clientId_fkey') THEN
    ALTER TABLE "QrCodeSignup"
      ADD CONSTRAINT "QrCodeSignup_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE public."QrCode" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."QrCodeScan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."QrCodeSignup" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."QrCode" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."QrCodeScan" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."QrCodeSignup" FROM anon, authenticated;
