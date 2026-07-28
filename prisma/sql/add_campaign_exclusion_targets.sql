CREATE TABLE IF NOT EXISTS "CampaignExclusionTarget" (
  "campaignId" TEXT NOT NULL,
  "excludedCampaignId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CampaignExclusionTarget_pkey" PRIMARY KEY ("campaignId", "excludedCampaignId"),
  CONSTRAINT "CampaignExclusionTarget_distinct_campaigns_check" CHECK ("campaignId" <> "excludedCampaignId"),
  CONSTRAINT "CampaignExclusionTarget_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CampaignExclusionTarget_excludedCampaignId_fkey" FOREIGN KEY ("excludedCampaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "CampaignExclusionTarget_excludedCampaignId_idx"
  ON "CampaignExclusionTarget"("excludedCampaignId");

ALTER TABLE public."CampaignExclusionTarget" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."CampaignExclusionTarget" FROM anon, authenticated;
