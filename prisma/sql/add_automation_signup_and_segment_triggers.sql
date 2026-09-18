-- Two new automation triggers:
--   SIGNUP_NO_BOOKING - signed up X days ago and still has no booking
--   SEGMENT_JOINED    - client newly matches one of the automation's target segments
-- ADD VALUE must run outside a transaction block, so keep these as bare statements.
ALTER TYPE "AutomationTrigger" ADD VALUE IF NOT EXISTS 'SIGNUP_NO_BOOKING';
ALTER TYPE "AutomationTrigger" ADD VALUE IF NOT EXISTS 'SEGMENT_JOINED';

ALTER TABLE "Automation"
  ADD COLUMN IF NOT EXISTS "segmentSyncedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "AutomationSegmentMember" (
  "automationId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "studioId" TEXT NOT NULL,
  "baseline" BOOLEAN NOT NULL DEFAULT false,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AutomationSegmentMember_pkey" PRIMARY KEY ("automationId", "clientId"),
  CONSTRAINT "AutomationSegmentMember_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "AutomationSegmentMember_studioId_clientId_idx" ON "AutomationSegmentMember"("studioId", "clientId");

ALTER TABLE public."AutomationSegmentMember" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."AutomationSegmentMember" FROM anon, authenticated;
