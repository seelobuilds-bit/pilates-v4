-- Which link was clicked in a tracked email (campaigns and automations).
-- Filled from the email provider's "email.clicked" webhook. Safe to run more
-- than once. The app keeps working without this table: only the per-link
-- breakdown is missing until it exists.
CREATE TABLE IF NOT EXISTS "EmailLinkClick" (
  "id" TEXT NOT NULL,
  "link" TEXT NOT NULL,
  "clickedAt" TIMESTAMP(3) NOT NULL,
  "eventKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT,
  "campaignId" TEXT,
  "automationId" TEXT,
  "messageId" TEXT NOT NULL,
  CONSTRAINT "EmailLinkClick_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmailLinkClick_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "EmailLinkClick_eventKey_key" ON "EmailLinkClick"("eventKey");
CREATE INDEX IF NOT EXISTS "EmailLinkClick_campaignId_idx" ON "EmailLinkClick"("campaignId");
CREATE INDEX IF NOT EXISTS "EmailLinkClick_automationId_idx" ON "EmailLinkClick"("automationId");
CREATE INDEX IF NOT EXISTS "EmailLinkClick_messageId_idx" ON "EmailLinkClick"("messageId");
CREATE INDEX IF NOT EXISTS "EmailLinkClick_studioId_clickedAt_idx" ON "EmailLinkClick"("studioId", "clickedAt");

ALTER TABLE public."EmailLinkClick" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."EmailLinkClick" FROM anon, authenticated;
