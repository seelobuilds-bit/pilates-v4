CREATE TABLE IF NOT EXISTS "CampaignSegmentTarget" (
  "campaignId" TEXT NOT NULL,
  "segmentId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CampaignSegmentTarget_pkey" PRIMARY KEY ("campaignId", "segmentId"),
  CONSTRAINT "CampaignSegmentTarget_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CampaignSegmentTarget_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "Segment"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "CampaignSegmentTarget_segmentId_idx" ON "CampaignSegmentTarget"("segmentId");

CREATE TABLE IF NOT EXISTS "AutomationSegmentTarget" (
  "automationId" TEXT NOT NULL,
  "segmentId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AutomationSegmentTarget_pkey" PRIMARY KEY ("automationId", "segmentId"),
  CONSTRAINT "AutomationSegmentTarget_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AutomationSegmentTarget_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "Segment"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "AutomationSegmentTarget_segmentId_idx" ON "AutomationSegmentTarget"("segmentId");

INSERT INTO "CampaignSegmentTarget" ("campaignId", "segmentId")
SELECT "id", "segmentId"
FROM "Campaign"
WHERE "segmentId" IS NOT NULL
ON CONFLICT ("campaignId", "segmentId") DO NOTHING;

INSERT INTO "AutomationSegmentTarget" ("automationId", "segmentId")
SELECT "id", "segmentId"
FROM "Automation"
WHERE "segmentId" IS NOT NULL
ON CONFLICT ("automationId", "segmentId") DO NOTHING;
