-- CreateEnum
CREATE TYPE "PaymentOrigin" AS ENUM ('BOOKING', 'STORE', 'IN_APP_PURCHASE', 'INSTRUCTOR_CHARGE', 'TAP_TO_PAY');

-- CreateEnum
CREATE TYPE "PaymentCollectionMethod" AS ENUM ('ONLINE', 'CARD_ON_FILE', 'TAP_TO_PAY');

-- CreateEnum
CREATE TYPE "StudioServiceRequestType" AS ENUM ('PHYSIO', 'SERVICE', 'SOFTWARE_TRAINING');

-- CreateEnum
CREATE TYPE "StudioServiceRequesterType" AS ENUM ('OWNER', 'TEACHER');

-- CreateEnum
CREATE TYPE "StoreConnectionPlatform" AS ENUM ('TIKTOK_SHOP');

-- CreateEnum
CREATE TYPE "ClientFormType" AS ENUM ('WAIVER', 'HEALTH_AND_SAFETY', 'ONBOARDING', 'COMPLIANCE', 'CUSTOM');

-- CreateEnum
CREATE TYPE "ClientFormStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ClientFormSubmissionStatus" AS ENUM ('PENDING', 'COMPLETED', 'REVOKED');

-- AlterEnum
ALTER TYPE "ProductCategory" ADD VALUE 'DRINKS';

-- AlterTable
ALTER TABLE "ClassFlowContent" ADD COLUMN     "createdByTeacherId" TEXT,
ADD COLUMN     "inspirationTimestampSeconds" INTEGER;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "cardPresent" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "collectionMethod" "PaymentCollectionMethod" NOT NULL DEFAULT 'ONLINE',
ADD COLUMN     "initiatedByUserId" TEXT,
ADD COLUMN     "mobileTapToPayReference" TEXT,
ADD COLUMN     "origin" "PaymentOrigin" NOT NULL DEFAULT 'BOOKING';

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "brandName" TEXT,
ADD COLUMN     "isThirdPartyBrand" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "StudioAppConfig" ADD COLUMN     "teacherClassFlowContributionEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "StudioStore" ADD COLUMN     "showOnBookingEmbed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "StudioServiceRequest" (
    "id" TEXT NOT NULL,
    "type" "StudioServiceRequestType" NOT NULL,
    "requesterType" "StudioServiceRequesterType" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "serviceLabel" TEXT,
    "preferredDate1" TIMESTAMP(3),
    "preferredDate2" TIMESTAMP(3),
    "preferredDate3" TIMESTAMP(3),
    "scheduledStart" TIMESTAMP(3),
    "scheduledEnd" TIMESTAMP(3),
    "status" "TrainingRequestStatus" NOT NULL DEFAULT 'PENDING',
    "contactName" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "contactPhone" TEXT,
    "attendeeCount" INTEGER NOT NULL DEFAULT 1,
    "notes" TEXT,
    "adminNotes" TEXT,
    "estimatedCost" DOUBLE PRECISION,
    "finalCost" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "studioId" TEXT NOT NULL,
    "requesterTeacherId" TEXT,
    "moduleContentId" TEXT,

    CONSTRAINT "StudioServiceRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudioStoreConnection" (
    "id" TEXT NOT NULL,
    "platform" "StoreConnectionPlatform" NOT NULL,
    "externalAccountId" TEXT,
    "displayName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'disconnected',
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "storeId" TEXT NOT NULL,

    CONSTRAINT "StudioStoreConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudioStoreAffiliateLink" (
    "id" TEXT NOT NULL,
    "platform" "StoreConnectionPlatform" NOT NULL DEFAULT 'TIKTOK_SHOP',
    "title" TEXT,
    "affiliateCode" TEXT,
    "destinationUrl" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "storeId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "studioProductId" TEXT,

    CONSTRAINT "StudioStoreAffiliateLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientFormTemplate" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "type" "ClientFormType" NOT NULL,
    "status" "ClientFormStatus" NOT NULL DEFAULT 'DRAFT',
    "schemaJson" JSONB NOT NULL,
    "isRequired" BOOLEAN NOT NULL DEFAULT false,
    "profileVisible" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "studioId" TEXT NOT NULL,

    CONSTRAINT "ClientFormTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientFormSubmission" (
    "id" TEXT NOT NULL,
    "status" "ClientFormSubmissionStatus" NOT NULL DEFAULT 'PENDING',
    "answersJson" JSONB NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "signatureName" TEXT,
    "signedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "studioId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,

    CONSTRAINT "ClientFormSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StudioServiceRequest_studioId_status_type_idx" ON "StudioServiceRequest"("studioId", "status", "type");

-- CreateIndex
CREATE INDEX "StudioServiceRequest_requesterTeacherId_idx" ON "StudioServiceRequest"("requesterTeacherId");

-- CreateIndex
CREATE INDEX "StudioServiceRequest_moduleContentId_idx" ON "StudioServiceRequest"("moduleContentId");

-- CreateIndex
CREATE UNIQUE INDEX "StudioStoreConnection_storeId_platform_key" ON "StudioStoreConnection"("storeId", "platform");

-- CreateIndex
CREATE INDEX "StudioStoreAffiliateLink_storeId_teacherId_isActive_idx" ON "StudioStoreAffiliateLink"("storeId", "teacherId", "isActive");

-- CreateIndex
CREATE INDEX "StudioStoreAffiliateLink_studioProductId_idx" ON "StudioStoreAffiliateLink"("studioProductId");

-- CreateIndex
CREATE INDEX "ClientFormTemplate_studioId_status_type_idx" ON "ClientFormTemplate"("studioId", "status", "type");

-- CreateIndex
CREATE INDEX "ClientFormSubmission_studioId_status_idx" ON "ClientFormSubmission"("studioId", "status");

-- CreateIndex
CREATE INDEX "ClientFormSubmission_clientId_status_idx" ON "ClientFormSubmission"("clientId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ClientFormSubmission_clientId_templateId_key" ON "ClientFormSubmission"("clientId", "templateId");

-- CreateIndex
CREATE INDEX "StudioProduct_isActive_displayOrder_idx" ON "StudioProduct"("isActive", "displayOrder");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_initiatedByUserId_fkey" FOREIGN KEY ("initiatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassFlowContent" ADD CONSTRAINT "ClassFlowContent_createdByTeacherId_fkey" FOREIGN KEY ("createdByTeacherId") REFERENCES "Teacher"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudioServiceRequest" ADD CONSTRAINT "StudioServiceRequest_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudioServiceRequest" ADD CONSTRAINT "StudioServiceRequest_requesterTeacherId_fkey" FOREIGN KEY ("requesterTeacherId") REFERENCES "Teacher"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudioServiceRequest" ADD CONSTRAINT "StudioServiceRequest_moduleContentId_fkey" FOREIGN KEY ("moduleContentId") REFERENCES "ClassFlowContent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudioStoreConnection" ADD CONSTRAINT "StudioStoreConnection_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "StudioStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudioStoreAffiliateLink" ADD CONSTRAINT "StudioStoreAffiliateLink_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "StudioStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudioStoreAffiliateLink" ADD CONSTRAINT "StudioStoreAffiliateLink_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudioStoreAffiliateLink" ADD CONSTRAINT "StudioStoreAffiliateLink_studioProductId_fkey" FOREIGN KEY ("studioProductId") REFERENCES "StudioProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientFormTemplate" ADD CONSTRAINT "ClientFormTemplate_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientFormSubmission" ADD CONSTRAINT "ClientFormSubmission_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientFormSubmission" ADD CONSTRAINT "ClientFormSubmission_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientFormSubmission" ADD CONSTRAINT "ClientFormSubmission_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ClientFormTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
