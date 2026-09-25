-- Inbox follow-up (RRF-042): who is following up a customer conversation, its state
-- (open / waiting on the customer / done) and "Replied outside CURRENT" notes.
-- Additive only: two new tables. Until this is applied the inbox still shows "Needs a reply"
-- from the messages themselves; assigning, changing a state and adding a note answer
-- "not ready yet" instead of failing. Safe to run twice.
CREATE TABLE IF NOT EXISTS "InboxConversation" (
  "id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open',
  "statusChangedAt" TIMESTAMP(3),
  "statusChangedById" TEXT,
  "assignedToUserId" TEXT,
  "assignedAt" TIMESTAMP(3),
  "assignedById" TEXT,
  "lastReplyAt" TIMESTAMP(3),
  "lastReplyById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  CONSTRAINT "InboxConversation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "InboxConversationNote" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'replied_outside',
  "method" TEXT,
  "body" TEXT NOT NULL DEFAULT '',
  "createdById" TEXT,
  "createdByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "studioId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  CONSTRAINT "InboxConversationNote_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "InboxConversation_studioId_clientId_key"
  ON "InboxConversation" ("studioId", "clientId");

CREATE INDEX IF NOT EXISTS "InboxConversation_studioId_updatedAt_idx"
  ON "InboxConversation" ("studioId", "updatedAt");

CREATE INDEX IF NOT EXISTS "InboxConversation_studioId_assignedToUserId_idx"
  ON "InboxConversation" ("studioId", "assignedToUserId");

CREATE INDEX IF NOT EXISTS "InboxConversationNote_studioId_clientId_createdAt_idx"
  ON "InboxConversationNote" ("studioId", "clientId", "createdAt");

CREATE INDEX IF NOT EXISTS "InboxConversationNote_studioId_createdAt_idx"
  ON "InboxConversationNote" ("studioId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversation_studioId_fkey') THEN
    ALTER TABLE "InboxConversation"
      ADD CONSTRAINT "InboxConversation_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversation_clientId_fkey') THEN
    ALTER TABLE "InboxConversation"
      ADD CONSTRAINT "InboxConversation_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversation_status_check') THEN
    ALTER TABLE "InboxConversation"
      ADD CONSTRAINT "InboxConversation_status_check"
      CHECK ("status" IN ('open', 'waiting', 'done'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversationNote_studioId_fkey') THEN
    ALTER TABLE "InboxConversationNote"
      ADD CONSTRAINT "InboxConversationNote_studioId_fkey"
      FOREIGN KEY ("studioId") REFERENCES "Studio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversationNote_clientId_fkey') THEN
    ALTER TABLE "InboxConversationNote"
      ADD CONSTRAINT "InboxConversationNote_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversationNote_kind_check') THEN
    ALTER TABLE "InboxConversationNote"
      ADD CONSTRAINT "InboxConversationNote_kind_check"
      CHECK ("kind" IN ('replied_outside'));
  END IF;
END $$;

ALTER TABLE public."InboxConversation" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."InboxConversation" FROM anon, authenticated;

ALTER TABLE public."InboxConversationNote" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."InboxConversationNote" FROM anon, authenticated;
