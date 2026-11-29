-- Ads, first step (Marketing > Ads): the clip library and the edit plans written from it.
-- Additive only: three new tables, nothing else changes. Safe to run twice.
-- Nothing reads these tables until CURRENT turns on "Ads: clip library and edit plans"
-- (ads.contentLibrary) for a studio on the Features & rules tab. Nothing here talks to Meta
-- and nothing spends money.
CREATE TABLE IF NOT EXISTS "AdClip" (
    "id" TEXT NOT NULL,
    "studioId" TEXT NOT NULL,
    "uploadedById" TEXT,
    "title" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "storageBucket" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "durationSeconds" DOUBLE PRECISION,
    "width" INTEGER,
    "height" INTEGER,
    "posterDataUrl" TEXT,
    "sampleFrames" JSONB,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "statusReason" TEXT,
    "tagClaimedAt" TIMESTAMP(3),
    "transcriptStatus" TEXT NOT NULL DEFAULT 'NONE',
    "transcript" TEXT,
    "transcriptCues" JSONB,
    "muxAssetId" TEXT,
    "muxPlaybackId" TEXT,
    "tags" JSONB,
    "tagModel" TEXT,
    "tagInputTokens" INTEGER,
    "tagOutputTokens" INTEGER,
    "taggedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdClip_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AdPlanRun" (
    "id" TEXT NOT NULL,
    "studioId" TEXT NOT NULL,
    "createdById" TEXT,
    "status" TEXT NOT NULL DEFAULT 'WRITING',
    "statusReason" TEXT,
    "brief" JSONB NOT NULL,
    "clipCount" INTEGER NOT NULL DEFAULT 0,
    "model" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPlanRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AdEditPlan" (
    "id" TEXT NOT NULL,
    "studioId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "storyline" TEXT NOT NULL,
    "storylineTitle" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "lengthSeconds" DOUBLE PRECISION NOT NULL,
    "plan" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "parentPlanId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdEditPlan_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AdClip_studioId_createdAt_idx" ON "AdClip"("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "AdClip_status_idx" ON "AdClip"("status");
CREATE UNIQUE INDEX IF NOT EXISTS "AdClip_storageBucket_storagePath_key" ON "AdClip"("storageBucket", "storagePath");
CREATE INDEX IF NOT EXISTS "AdPlanRun_studioId_createdAt_idx" ON "AdPlanRun"("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "AdEditPlan_studioId_createdAt_idx" ON "AdEditPlan"("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "AdEditPlan_runId_idx" ON "AdEditPlan"("runId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AdEditPlan_runId_fkey') THEN
    ALTER TABLE "AdEditPlan" ADD CONSTRAINT "AdEditPlan_runId_fkey"
      FOREIGN KEY ("runId") REFERENCES "AdPlanRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Only the app's own server reads these tables: no access for the public database roles.
ALTER TABLE public."AdClip" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AdPlanRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AdEditPlan" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."AdClip" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."AdPlanRun" FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public."AdEditPlan" FROM anon, authenticated;
