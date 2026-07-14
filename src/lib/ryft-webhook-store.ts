import { randomUUID } from "node:crypto"
import { db } from "@/lib/db"
import {
  getRyftWebhookRetryDelayMs,
  getRyftEventAccountScope,
  ryftEventOccurredAt,
  type RyftWebhookEvent,
} from "@/lib/ryft-webhook-event"
import { projectRyftWebhookEvent, ryftWebhookPayloadJson } from "@/lib/ryft-webhook-projection"

const PROVIDER = "RYFT" as const
const MAX_ATTEMPTS = 10
const LEASE_MS = 5 * 60 * 1000

function isPrismaUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002")
}

function safeHeader(value: string | null | undefined, maxLength = 500) {
  return value ? value.trim().slice(0, maxLength) : null
}

async function resolveEventStudioId(event: RyftWebhookEvent) {
  const scope = getRyftEventAccountScope(event)
  if (scope !== "platform") {
    const account = await db.paymentAccount.findFirst({
      where: { provider: PROVIDER, providerAccountId: scope },
      select: { studioId: true },
    })
    if (account) return account.studioId
  }

  const metadata = event.data.metadata
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null
  const studioId = (metadata as Record<string, unknown>).studioId
  if (typeof studioId !== "string" || !studioId) return null
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { id: true } })
  return studio?.id || null
}

export async function ingestRyftWebhookEvent(input: {
  event: RyftWebhookEvent
  signature?: string | null
  requestId?: string | null
}) {
  const accountScopeId = getRyftEventAccountScope(input.event)
  const studioId = await resolveEventStudioId(input.event)

  try {
    const created = await db.paymentWebhookEvent.create({
      data: {
        provider: PROVIDER,
        accountScopeId,
        providerEventId: input.event.id,
        eventType: input.event.eventType,
        payload: ryftWebhookPayloadJson(input.event),
        signature: safeHeader(input.signature),
        requestId: safeHeader(input.requestId, 200),
        status: "RECEIVED",
        providerCreatedAt: ryftEventOccurredAt(input.event),
        studioId,
      },
    })
    return { event: created, duplicate: false }
  } catch (error) {
    if (!isPrismaUniqueViolation(error)) throw error
    const existing = await db.paymentWebhookEvent.findFirst({
      where: {
        provider: PROVIDER,
        accountScopeId,
        providerEventId: input.event.id,
      },
    })
    if (!existing) throw error
    return { event: existing, duplicate: true }
  }
}

function errorSummary(error: unknown) {
  if (error instanceof Error) {
    return {
      code: error.name.slice(0, 100),
      message: error.message.slice(0, 1000),
    }
  }
  return { code: "UnknownError", message: "Unknown Ryft webhook processing error" }
}

function parseStoredEvent(payload: unknown): RyftWebhookEvent {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Stored Ryft webhook payload is invalid")
  }
  const event = payload as Record<string, unknown>
  if (
    typeof event.id !== "string" ||
    typeof event.eventType !== "string" ||
    !event.data ||
    typeof event.data !== "object" ||
    Array.isArray(event.data) ||
    typeof event.createdTimestamp !== "number"
  ) {
    throw new Error("Stored Ryft webhook payload is incomplete")
  }
  return {
    id: event.id,
    eventType: event.eventType,
    data: event.data as Record<string, unknown>,
    accountId: typeof event.accountId === "string" ? event.accountId : null,
    createdTimestamp: event.createdTimestamp,
  }
}

export async function processRyftWebhookBatch(options: {
  limit?: number
  providerEventId?: string
  workerId?: string
} = {}) {
  const limit = Math.min(50, Math.max(1, Math.floor(options.limit || 10)))
  const workerId = options.workerId || `ryft-webhook-${randomUUID()}`
  const now = new Date()

  const candidates = await db.paymentWebhookEvent.findMany({
    where: {
      provider: PROVIDER,
      ...(options.providerEventId ? { providerEventId: options.providerEventId } : {}),
      OR: [
        { status: "RECEIVED" },
        {
          status: "RETRYABLE_FAILED",
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        },
        { status: "PROCESSING", leaseExpiresAt: { lt: now } },
      ],
    },
    orderBy: [{ providerCreatedAt: "asc" }, { receivedAt: "asc" }],
    take: limit,
  })

  const summary = { claimed: 0, processed: 0, ignored: 0, retryableFailed: 0, deadLettered: 0 }

  for (const candidate of candidates) {
    const leaseExpiresAt = new Date(Date.now() + LEASE_MS)
    const claimed = await db.paymentWebhookEvent.updateMany({
      where: {
        id: candidate.id,
        updatedAt: candidate.updatedAt,
        status: candidate.status,
      },
      data: {
        status: "PROCESSING",
        attemptCount: { increment: 1 },
        leaseOwner: workerId,
        leaseExpiresAt,
        nextAttemptAt: null,
      },
    })
    if (claimed.count !== 1) continue
    summary.claimed += 1
    const attemptNumber = candidate.attemptCount + 1

    try {
      const event = parseStoredEvent(candidate.payload)
      const result = await projectRyftWebhookEvent({
        event,
        accountScopeId: candidate.accountScopeId,
      })
      await db.paymentWebhookEvent.updateMany({
        where: { id: candidate.id, leaseOwner: workerId },
        data: {
          status: result.status,
          processedAt: new Date(),
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      })
      if (result.status === "IGNORED") summary.ignored += 1
      else summary.processed += 1
    } catch (error) {
      const finalAttempt = attemptNumber >= MAX_ATTEMPTS
      const failure = errorSummary(error)
      await db.paymentWebhookEvent.updateMany({
        where: { id: candidate.id, leaseOwner: workerId },
        data: {
          status: finalAttempt ? "DEAD_LETTER" : "RETRYABLE_FAILED",
          nextAttemptAt: finalAttempt
            ? null
            : new Date(Date.now() + getRyftWebhookRetryDelayMs(attemptNumber)),
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: failure.code,
          lastErrorMessage: failure.message,
        },
      })
      if (finalAttempt) summary.deadLettered += 1
      else summary.retryableFailed += 1
      console.error("Ryft webhook projection failed", {
        webhookEventId: candidate.id,
        providerEventId: candidate.providerEventId,
        attemptNumber,
        error,
      })
    }
  }

  return summary
}

export async function replayRyftWebhookEvent(id: string) {
  const existing = await db.paymentWebhookEvent.findFirst({
    where: { id, provider: PROVIDER },
  })
  if (!existing) return null
  const reset = await db.paymentWebhookEvent.update({
    where: { id },
    data: {
      status: "RECEIVED",
      attemptCount: 0,
      nextAttemptAt: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      processedAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
    },
  })
  return reset
}
