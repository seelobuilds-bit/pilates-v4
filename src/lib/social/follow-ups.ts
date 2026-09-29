import { SocialPlatform } from "@prisma/client"
import { db } from "@/lib/db"
import { sendLiveSocialMessage } from "@/lib/social/live-messaging"
import { cleanAppBaseUrl } from "@/lib/studio-links"

type ParsedFollowUpMessage = {
  message: string
  delayMinutes: number
}

type ScheduledInstagramFollowUpPayload = {
  eventId: string | null
  referenceId: string
  flowId: string
  accountId: string
  platformUserId: string
  platformUsername: string | null
  followUpIndex: number
  message: string
  includeBookingLink: boolean
  bookingMessage: string | null
  trackingLinkUrl: string | null
  baseTimeIso: string
}

type FollowUpDispatchConfig = {
  token: string
  qstashUrl: string
  baseUrl: string
  workerSecret: string
}

function safePositiveDelay(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 0
  return Math.max(0, Math.round(parsed))
}

export function parseFollowUpMessages(rawValue: string | null): ParsedFollowUpMessage[] {
  if (!rawValue) return []

  try {
    const parsed = JSON.parse(rawValue)
    if (!Array.isArray(parsed)) return []

    return parsed
      .map((item) => {
        if (!item || typeof item !== "object") return null
        const message = String((item as { message?: unknown }).message || "").trim()
        if (!message) return null
        return {
          message,
          delayMinutes: safePositiveDelay((item as { delayMinutes?: unknown }).delayMinutes),
        }
      })
      .filter((item): item is ParsedFollowUpMessage => item !== null)
  } catch {
    return []
  }
}

function resolveSocialFollowUpBaseUrl() {
  const previewBase =
    process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : ""

  const configuredBase =
    process.env.SOCIAL_FOLLOW_UP_BASE_URL?.trim() ||
    previewBase ||
    process.env.AUTOMATION_BASE_URL?.trim() ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    cleanAppBaseUrl(process.env.NEXTAUTH_URL) ||
    ""

  return configuredBase.replace(/\/+$/, "")
}

function getSocialFollowUpWorkerSecret() {
  return (
    process.env.SOCIAL_FOLLOW_UP_WORKER_SECRET?.trim() ||
    process.env.AUTOMATION_WORKER_SECRET?.trim() ||
    ""
  )
}

function getFollowUpDispatchConfig(): FollowUpDispatchConfig | null {
  const token = process.env.QSTASH_TOKEN?.trim()
  const workerSecret = getSocialFollowUpWorkerSecret()
  const baseUrl = resolveSocialFollowUpBaseUrl()

  if (!token || !workerSecret || !baseUrl) {
    return null
  }

  return {
    token,
    workerSecret,
    baseUrl,
    qstashUrl: (process.env.QSTASH_URL?.trim() || "https://qstash.upstash.io").replace(/\/+$/, ""),
  }
}

function buildAutomatedFollowUpContent(input: {
  message: string
  includeBookingLink: boolean
  bookingMessage: string | null
  trackingLinkUrl: string | null
}) {
  const parts = [input.message.trim()].filter(Boolean)

  if (input.includeBookingLink && input.trackingLinkUrl) {
    if (input.bookingMessage?.trim()) {
      parts.push(input.bookingMessage.trim())
    }
    parts.push(input.trackingLinkUrl)
  }

  return parts.join("\n\n").trim()
}

function buildFollowUpMessageMarker(referenceId: string, followUpIndex: number) {
  return `followup:${referenceId}:${followUpIndex}`
}

function buildFollowUpReferenceId(input: {
  eventId: string | null
  flowId: string
  accountId: string
  platformUserId: string
  followUpIndex: number
  baseTime: Date
}) {
  if (input.eventId) {
    return input.eventId
  }

  const safeBaseTime = Number.isFinite(input.baseTime.getTime())
    ? input.baseTime.toISOString()
    : new Date().toISOString()

  return [
    "synthetic",
    input.flowId,
    input.accountId,
    input.platformUserId,
    safeBaseTime,
    String(input.followUpIndex),
  ].join(":")
}

async function dispatchScheduledFollowUp(
  payload: ScheduledInstagramFollowUpPayload,
  runAt: Date
) {
  const config = getFollowUpDispatchConfig()
  if (!config) {
    return { ok: false as const, reason: "Follow-up dispatch is not configured" }
  }

  const destination = `${config.baseUrl}/api/internal/social/follow-ups`
  const response = await fetch(`${config.qstashUrl}/v2/publish/${destination}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
      "Upstash-Method": "POST",
      "Upstash-Not-Before": String(Math.max(Math.floor(runAt.getTime() / 1000), Math.floor(Date.now() / 1000))),
      "Upstash-Retries": "5",
      "Upstash-Retry-Delay": "pow(2, retried) * 1000",
      "Upstash-Forward-x-social-worker-secret": config.workerSecret,
      "Upstash-Label": "instagram-follow-up",
    },
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    const text = await response.text().catch(() => "")
    return {
      ok: false as const,
      reason: text || `QStash publish failed with ${response.status}`,
    }
  }

  const body = (await response.json().catch(() => null)) as { messageId?: string } | null
  return { ok: true as const, messageId: body?.messageId || null }
}

export async function scheduleInstagramFollowUpsForEvent(input: {
  eventId: string | null
  flowId: string
  accountId: string
  platformUserId: string
  platformUsername: string | null
  baseTime: Date
  includeBookingLink: boolean
  bookingMessage: string | null
  trackingLinkUrl: string | null
  followUpMessages: string | null
}) {
  const followUps = parseFollowUpMessages(input.followUpMessages)
  if (followUps.length === 0) {
    return { scheduledCount: 0, failedCount: 0, failures: [] as string[] }
  }

  const failures: string[] = []
  let scheduledCount = 0

  for (const [followUpIndex, followUp] of followUps.entries()) {
    const runAt = new Date(input.baseTime.getTime() + followUp.delayMinutes * 60 * 1000)
    const referenceId = buildFollowUpReferenceId({
      eventId: input.eventId,
      flowId: input.flowId,
      accountId: input.accountId,
      platformUserId: input.platformUserId,
      followUpIndex,
      baseTime: input.baseTime,
    })
    const dispatchResult = await dispatchScheduledFollowUp(
      {
        eventId: input.eventId,
        referenceId,
        flowId: input.flowId,
        accountId: input.accountId,
        platformUserId: input.platformUserId,
        platformUsername: input.platformUsername,
        followUpIndex,
        message: followUp.message,
        includeBookingLink: input.includeBookingLink,
        bookingMessage: input.bookingMessage,
        trackingLinkUrl: input.trackingLinkUrl,
        baseTimeIso: input.baseTime.toISOString(),
      },
      runAt
    )

    if (!dispatchResult.ok) {
      failures.push(`followUp:${followUpIndex}:${dispatchResult.reason}`)
      continue
    }

    scheduledCount += 1
  }

  return {
    scheduledCount,
    failedCount: failures.length,
    failures,
  }
}

export async function processInstagramFollowUpDelivery(
  payload: ScheduledInstagramFollowUpPayload,
  now = new Date()
) {
  const event = payload.eventId
    ? await db.socialMediaFlowEvent.findUnique({
        where: { id: payload.eventId },
        select: {
          id: true,
          flowId: true,
          platformUserId: true,
          platformUsername: true,
          responseSent: true,
          responseAt: true,
          createdAt: true,
          converted: true,
          flow: {
            select: {
              id: true,
              isActive: true,
              account: {
                select: {
                  id: true,
                  isActive: true,
                  platform: true,
                  platformUserId: true,
                  accessToken: true,
                },
              },
            },
          },
        },
      })
    : null

  const baseTimeFromPayload = new Date(payload.baseTimeIso)
  const baseTime = event?.responseAt || event?.createdAt || baseTimeFromPayload
  const followUpMarker = buildFollowUpMessageMarker(payload.referenceId, payload.followUpIndex)

  const flowAccount = event?.flow.account
    ? {
        id: event.flow.account.id,
        isActive: event.flow.account.isActive,
        platform: event.flow.account.platform,
        platformUserId: event.flow.account.platformUserId,
        accessToken: event.flow.account.accessToken,
      }
    : await db.socialMediaAccount.findFirst({
        where: {
          id: payload.accountId,
          isActive: true,
        },
        select: {
          id: true,
          isActive: true,
          platform: true,
          platformUserId: true,
          accessToken: true,
        },
      })

  const flow = event?.flow
    ? {
        id: event.flow.id,
        isActive: event.flow.isActive,
      }
    : await db.socialMediaFlow.findFirst({
        where: {
          id: payload.flowId,
          accountId: payload.accountId,
        },
        select: {
          id: true,
          isActive: true,
        },
      })

  if (!flowAccount || !flow || flow.id !== payload.flowId || flowAccount.id !== payload.accountId) {
    return { ok: true, status: "stale-payload" as const }
  }

  if (event && event.platformUserId !== payload.platformUserId) {
    return { ok: true, status: "stale-payload" as const }
  }

  if ((event && !event.responseSent) || !flow.isActive || !flowAccount.isActive || event?.converted) {
    return { ok: true, status: "cancelled" as const }
  }

  const existingFollowUp = await db.socialMediaMessage.findFirst({
    where: {
      accountId: flowAccount.id,
      platformUserId: payload.platformUserId,
      platformMessageId: {
        contains: followUpMarker,
      },
    },
    select: { id: true },
  })

  if (existingFollowUp) {
    return { ok: true, status: "already-sent" as const }
  }

  const inboundReplyAfterAutomation = await db.socialMediaMessage.findFirst({
    where: {
      accountId: flowAccount.id,
      platformUserId: payload.platformUserId,
      direction: "INBOUND",
      createdAt: {
        gt: baseTime,
      },
    },
    select: { id: true },
  })

  if (inboundReplyAfterAutomation) {
    return { ok: true, status: "stopped-on-reply" as const }
  }

  const content = buildAutomatedFollowUpContent({
    message: payload.message,
    includeBookingLink: payload.includeBookingLink,
    bookingMessage: payload.bookingMessage,
    trackingLinkUrl: payload.trackingLinkUrl,
  })

  if (!content) {
    return { ok: true, status: "empty-content" as const }
  }

  const sendResult = await sendLiveSocialMessage({
    account: {
      platform: flowAccount.platform,
      platformUserId: flowAccount.platformUserId,
      accessToken: flowAccount.accessToken,
    },
    recipientPlatformUserId: payload.platformUserId,
    content,
  })

  if (!sendResult.ok) {
    return {
      ok: false,
      status: "send-failed" as const,
      error: sendResult.error,
      providerStatus: sendResult.status,
    }
  }

  await db.socialMediaMessage.create({
    data: {
      platform: SocialPlatform.INSTAGRAM,
      accountId: flowAccount.id,
      platformUserId: payload.platformUserId,
      platformUsername: payload.platformUsername,
      direction: "OUTBOUND",
      content,
      isRead: true,
      isAutomated: true,
      flowId: flow.id,
      platformMessageId: `${followUpMarker}${sendResult.providerMessageId ? `|${sendResult.providerMessageId}` : ""}`,
      createdAt: now,
    },
  })

  return {
    ok: true,
    status: "sent" as const,
    sentAt: now.toISOString(),
  }
}

export function getInstagramFollowUpDispatchStatus() {
  return {
    qstashConfigured: Boolean(process.env.QSTASH_TOKEN?.trim()),
    workerSecretConfigured: Boolean(getSocialFollowUpWorkerSecret()),
    baseUrlConfigured: Boolean(resolveSocialFollowUpBaseUrl()),
  }
}
