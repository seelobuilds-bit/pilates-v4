-- Studio assistant (the owner's own chat in the dashboard), first step.
-- Additive only: new tables, nothing else changes. Safe to run twice.
-- Nothing reads or writes it until CURRENT turns on "Studio assistant for the owner"
-- (staff.ownerAssistant) for a studio on the Features & rules tab.
-- One row per question: who asked, what the assistant looked up, and what it cost.
CREATE TABLE IF NOT EXISTS "StudioAssistantRun" (
    "id" TEXT NOT NULL,
    "studioId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DONE',
    "toolCalls" JSONB,
    "model" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudioAssistantRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "StudioAssistantRun_studioId_createdAt_idx"
    ON "StudioAssistantRun"("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "StudioAssistantRun_studioId_userId_conversationId_createdAt_idx"
    ON "StudioAssistantRun"("studioId", "userId", "conversationId", "createdAt");

-- What an answer showed besides words (report buttons, review cards), so a chat reopens as it was.
ALTER TABLE "StudioAssistantRun" ADD COLUMN IF NOT EXISTS "cards" JSONB;

-- A report Breeze wrote: the outline it is drawn from. No PDF file is stored.
CREATE TABLE IF NOT EXISTS "StudioAssistantReport" (
    "id" TEXT NOT NULL,
    "studioId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "spec" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudioAssistantReport_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "StudioAssistantReport_studioId_createdAt_idx"
    ON "StudioAssistantReport"("studioId", "createdAt");

ALTER TABLE public."StudioAssistantReport" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioAssistantReport" FROM anon, authenticated;

-- Something Breeze prepared for the owner to approve. Nothing in it is real until they do.
CREATE TABLE IF NOT EXISTS "StudioAssistantAction" (
    "id" TEXT NOT NULL,
    "studioId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "payload" JSONB NOT NULL,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "StudioAssistantAction_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "StudioAssistantAction_studioId_createdAt_idx"
    ON "StudioAssistantAction"("studioId", "createdAt");
CREATE INDEX IF NOT EXISTS "StudioAssistantAction_studioId_conversationId_status_idx"
    ON "StudioAssistantAction"("studioId", "conversationId", "status");

ALTER TABLE public."StudioAssistantAction" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioAssistantAction" FROM anon, authenticated;

-- What a word means at this studio, as its owner told Breeze.
CREATE TABLE IF NOT EXISTS "StudioAssistantMemory" (
    "id" TEXT NOT NULL,
    "studioId" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "meaning" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudioAssistantMemory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudioAssistantMemory_studioId_term_key"
    ON "StudioAssistantMemory"("studioId", "term");

ALTER TABLE public."StudioAssistantMemory" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioAssistantMemory" FROM anon, authenticated;

-- Only the server (service role) touches this table.
ALTER TABLE public."StudioAssistantRun" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public."StudioAssistantRun" FROM anon, authenticated;
