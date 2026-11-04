-- Reports > Accountancy: regular costs (rent, rates, direct debits, standing orders), costs paid,
-- receipts filed by month, staff wages and holidays, and the monthly pack for the accountant.
-- Additive only: six enums and seven new tables, nothing else changes. Safe to run twice.
-- Nothing shows until CURRENT turns on "Accountancy tab" (accounts.accountancyTab) for a studio.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AccountingCostCategory') THEN
    CREATE TYPE "AccountingCostCategory" AS ENUM ('RENT', 'RATES', 'UTILITIES', 'WAGES', 'INSURANCE', 'EQUIPMENT', 'MAINTENANCE', 'MARKETING', 'SOFTWARE', 'PROFESSIONAL_FEES', 'BANK_AND_CARD_FEES', 'SUPPLIES', 'TRAVEL', 'LOAN', 'TAX', 'OTHER');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AccountingPaymentMethod') THEN
    CREATE TYPE "AccountingPaymentMethod" AS ENUM ('DIRECT_DEBIT', 'STANDING_ORDER', 'CARD', 'BANK_TRANSFER', 'CASH', 'OTHER');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AccountingFrequency') THEN
    CREATE TYPE "AccountingFrequency" AS ENUM ('WEEKLY', 'FORTNIGHTLY', 'FOUR_WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AccountingReceiptReadStatus') THEN
    CREATE TYPE "AccountingReceiptReadStatus" AS ENUM ('PENDING', 'READ', 'NEEDS_CHECK', 'CONFIRMED', 'FAILED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StaffPayType') THEN
    CREATE TYPE "StaffPayType" AS ENUM ('HOURLY', 'PER_CLASS', 'SALARY');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StaffTimeKind') THEN
    CREATE TYPE "StaffTimeKind" AS ENUM ('WORKED', 'HOLIDAY', 'SICK', 'UNPAID_LEAVE');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "AccountingRecurringCost" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "payee" TEXT,
    "category" "AccountingCostCategory" NOT NULL DEFAULT 'OTHER',
    "method" "AccountingPaymentMethod" NOT NULL DEFAULT 'DIRECT_DEBIT',
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "vatRatePercent" DOUBLE PRECISION,
    "frequency" "AccountingFrequency" NOT NULL DEFAULT 'MONTHLY',
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "studioId" TEXT NOT NULL,
    "locationId" TEXT,

    CONSTRAINT "AccountingRecurringCost_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AccountingExpense" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "supplier" TEXT NOT NULL,
    "description" TEXT,
    "category" "AccountingCostCategory" NOT NULL DEFAULT 'OTHER',
    "method" "AccountingPaymentMethod" NOT NULL DEFAULT 'CARD',
    "amountMinor" INTEGER NOT NULL,
    "vatMinor" INTEGER,
    "vatRatePercent" DOUBLE PRECISION,
    "currency" TEXT NOT NULL,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "studioId" TEXT NOT NULL,
    "locationId" TEXT,
    "recurringCostId" TEXT,
    "receiptId" TEXT,

    CONSTRAINT "AccountingExpense_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AccountingReceipt" (
    "id" TEXT NOT NULL,
    "storageBucket" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "receiptDate" DATE,
    "folderMonth" TEXT NOT NULL,
    "category" "AccountingCostCategory" NOT NULL DEFAULT 'OTHER',
    "supplier" TEXT,
    "totalMinor" INTEGER,
    "vatMinor" INTEGER,
    "currency" TEXT,
    "readStatus" "AccountingReceiptReadStatus" NOT NULL DEFAULT 'PENDING',
    "readSource" TEXT,
    "readDetails" JSONB,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "studioId" TEXT NOT NULL,
    "locationId" TEXT,

    CONSTRAINT "AccountingReceipt_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "StaffWageProfile" (
    "id" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "role" TEXT,
    "payType" "StaffPayType" NOT NULL DEFAULT 'HOURLY',
    "hourlyRateMinor" INTEGER,
    "perClassRateMinor" INTEGER,
    "annualSalaryMinor" INTEGER,
    "currency" TEXT NOT NULL,
    "holidayAccrualPercent" DOUBLE PRECISION NOT NULL DEFAULT 8,
    "employerCostPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "countClassesAsHours" BOOLEAN NOT NULL DEFAULT true,
    "startDate" DATE,
    "endDate" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "studioId" TEXT NOT NULL,
    "teacherId" TEXT,
    "locationId" TEXT,

    CONSTRAINT "StaffWageProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "StaffTimeEntry" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" "StaffTimeKind" NOT NULL DEFAULT 'WORKED',
    "hours" DOUBLE PRECISION NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "studioId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,

    CONSTRAINT "StaffTimeEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AccountantSettings" (
    "studioId" TEXT NOT NULL,
    "accountantName" TEXT,
    "accountantEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sendDay" INTEGER NOT NULL DEFAULT 5,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "includeReceipts" BOOLEAN NOT NULL DEFAULT true,
    "copyOwner" BOOLEAN NOT NULL DEFAULT true,
    "lastSentMonth" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountantSettings_pkey" PRIMARY KEY ("studioId")
);

CREATE TABLE IF NOT EXISTS "AccountantMonthlySend" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "recipients" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "emailId" TEXT,
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "studioId" TEXT NOT NULL,

    CONSTRAINT "AccountantMonthlySend_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AccountingRecurringCost_studioId_isActive_idx" ON "AccountingRecurringCost"("studioId", "isActive");
CREATE UNIQUE INDEX IF NOT EXISTS "AccountingExpense_receiptId_key" ON "AccountingExpense"("receiptId");
CREATE INDEX IF NOT EXISTS "AccountingExpense_studioId_date_idx" ON "AccountingExpense"("studioId", "date");
CREATE INDEX IF NOT EXISTS "AccountingExpense_recurringCostId_date_idx" ON "AccountingExpense"("recurringCostId", "date");
CREATE INDEX IF NOT EXISTS "AccountingReceipt_studioId_folderMonth_idx" ON "AccountingReceipt"("studioId", "folderMonth");
CREATE INDEX IF NOT EXISTS "StaffWageProfile_studioId_isActive_idx" ON "StaffWageProfile"("studioId", "isActive");
CREATE UNIQUE INDEX IF NOT EXISTS "StaffWageProfile_studioId_teacherId_key" ON "StaffWageProfile"("studioId", "teacherId");
CREATE INDEX IF NOT EXISTS "StaffTimeEntry_profileId_date_idx" ON "StaffTimeEntry"("profileId", "date");
CREATE INDEX IF NOT EXISTS "StaffTimeEntry_studioId_date_idx" ON "StaffTimeEntry"("studioId", "date");
CREATE INDEX IF NOT EXISTS "AccountantMonthlySend_studioId_month_idx" ON "AccountantMonthlySend"("studioId", "month");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountingExpense_recurringCostId_fkey') THEN
    ALTER TABLE "AccountingExpense"
      ADD CONSTRAINT "AccountingExpense_recurringCostId_fkey"
      FOREIGN KEY ("recurringCostId") REFERENCES "AccountingRecurringCost"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountingExpense_receiptId_fkey') THEN
    ALTER TABLE "AccountingExpense"
      ADD CONSTRAINT "AccountingExpense_receiptId_fkey"
      FOREIGN KEY ("receiptId") REFERENCES "AccountingReceipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StaffTimeEntry_profileId_fkey') THEN
    ALTER TABLE "StaffTimeEntry"
      ADD CONSTRAINT "StaffTimeEntry_profileId_fkey"
      FOREIGN KEY ("profileId") REFERENCES "StaffWageProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountingRecurringCost_studioId_fkey') THEN
    ALTER TABLE "AccountingRecurringCost"
      ADD CONSTRAINT "AccountingRecurringCost_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountingExpense_studioId_fkey') THEN
    ALTER TABLE "AccountingExpense"
      ADD CONSTRAINT "AccountingExpense_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountingReceipt_studioId_fkey') THEN
    ALTER TABLE "AccountingReceipt"
      ADD CONSTRAINT "AccountingReceipt_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StaffWageProfile_studioId_fkey') THEN
    ALTER TABLE "StaffWageProfile"
      ADD CONSTRAINT "StaffWageProfile_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StaffTimeEntry_studioId_fkey') THEN
    ALTER TABLE "StaffTimeEntry"
      ADD CONSTRAINT "StaffTimeEntry_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountantSettings_studioId_fkey') THEN
    ALTER TABLE "AccountantSettings"
      ADD CONSTRAINT "AccountantSettings_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountantMonthlySend_studioId_fkey') THEN
    ALTER TABLE "AccountantMonthlySend"
      ADD CONSTRAINT "AccountantMonthlySend_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountingRecurringCost_locationId_fkey') THEN
    ALTER TABLE "AccountingRecurringCost"
      ADD CONSTRAINT "AccountingRecurringCost_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountingExpense_locationId_fkey') THEN
    ALTER TABLE "AccountingExpense"
      ADD CONSTRAINT "AccountingExpense_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountingReceipt_locationId_fkey') THEN
    ALTER TABLE "AccountingReceipt"
      ADD CONSTRAINT "AccountingReceipt_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StaffWageProfile_locationId_fkey') THEN
    ALTER TABLE "StaffWageProfile"
      ADD CONSTRAINT "StaffWageProfile_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StaffWageProfile_teacherId_fkey') THEN
    ALTER TABLE "StaffWageProfile"
      ADD CONSTRAINT "StaffWageProfile_teacherId_fkey"
      FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Sanity rules: amounts are whole cents/pence and the send day is one every month has.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AccountantSettings_sendDay_check') THEN
    ALTER TABLE "AccountantSettings" ADD CONSTRAINT "AccountantSettings_sendDay_check" CHECK ("sendDay" BETWEEN 1 AND 28);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StaffTimeEntry_hours_check') THEN
    ALTER TABLE "StaffTimeEntry" ADD CONSTRAINT "StaffTimeEntry_hours_check" CHECK ("hours" >= 0 AND "hours" <= 24);
  END IF;
END $$;

ALTER TABLE public."AccountingRecurringCost" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AccountingExpense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AccountingReceipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StaffWageProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StaffTimeEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AccountantSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AccountantMonthlySend" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."AccountingRecurringCost" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."AccountingExpense" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."AccountingReceipt" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."StaffWageProfile" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."StaffTimeEntry" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."AccountantSettings" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."AccountantMonthlySend" FROM anon, authenticated;
