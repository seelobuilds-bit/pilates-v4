DO $$ BEGIN
  CREATE TYPE "ClientFormRequestStatus" AS ENUM ('DRAFT', 'SENT', 'OPENED', 'COMPLETED', 'CANCELLED');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "ClientFormDeliveryChannel" AS ENUM ('EMAIL', 'SMS', 'MANUAL');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "OrderFulfillmentMethod" AS ENUM ('SHIPPING', 'IN_STUDIO');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "MerchOrder"
  ADD COLUMN IF NOT EXISTS "fulfillmentMethod" "OrderFulfillmentMethod" NOT NULL DEFAULT 'SHIPPING',
  ADD COLUMN IF NOT EXISTS "initiatedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentId" TEXT;

CREATE INDEX IF NOT EXISTS "MerchOrder_clientId_createdAt_idx" ON "MerchOrder"("clientId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "MerchOrder_paymentId_key" ON "MerchOrder"("paymentId");
CREATE INDEX IF NOT EXISTS "MerchOrder_paymentId_idx" ON "MerchOrder"("paymentId");

DO $$ BEGIN
  ALTER TABLE "MerchOrder"
    ADD CONSTRAINT "MerchOrder_initiatedByUserId_fkey"
    FOREIGN KEY ("initiatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "MerchOrder"
    ADD CONSTRAINT "MerchOrder_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS "ClientFormRequest" (
  "id" TEXT NOT NULL,
  "status" "ClientFormRequestStatus" NOT NULL DEFAULT 'DRAFT',
  "deliveryChannel" "ClientFormDeliveryChannel" NOT NULL DEFAULT 'EMAIL',
  "token" TEXT NOT NULL,
  "subject" TEXT,
  "message" TEXT,
  "sentAt" TIMESTAMP(3),
  "openedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "templateId" TEXT NOT NULL,
  "initiatedByUserId" TEXT,

  CONSTRAINT "ClientFormRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ClientFormRequest_token_key" ON "ClientFormRequest"("token");
CREATE INDEX IF NOT EXISTS "ClientFormRequest_studioId_status_createdAt_idx" ON "ClientFormRequest"("studioId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "ClientFormRequest_clientId_status_createdAt_idx" ON "ClientFormRequest"("clientId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "ClientFormRequest_templateId_status_idx" ON "ClientFormRequest"("templateId", "status");

DO $$ BEGIN
  ALTER TABLE "ClientFormRequest"
    ADD CONSTRAINT "ClientFormRequest_studioId_fkey"
    FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "ClientFormRequest"
    ADD CONSTRAINT "ClientFormRequest_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "ClientFormRequest"
    ADD CONSTRAINT "ClientFormRequest_templateId_fkey"
    FOREIGN KEY ("templateId") REFERENCES "ClientFormTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "ClientFormRequest"
    ADD CONSTRAINT "ClientFormRequest_initiatedByUserId_fkey"
    FOREIGN KEY ("initiatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
