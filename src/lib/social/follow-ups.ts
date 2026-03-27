import { SocialPlatform } from "@prisma/client"
import { db } from "@/lib/db"
import { sendLiveSocialMessage } from "@/lib/social/live-messaging"

type ParsedFollowUpMessage = {
  message: string
  delayMinutes: number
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

function buildFollowUpMessageMarker(flowEventId: string, followUpIndex: number) {
  return `followup:${flowEventId}:${followUpIndex}`
}

export async function processInstagramFollowUps(now = new Date()) {
  const followUpWindowMinutes = Math.max(
    1,
    Number.parseInt(process.env.SOCIAL_INSTAGRAM_FOLLOW_UP_WINDOW_MINUTES || "1440", 10) || 1440
  )

  const events = await db.socialMediaFlowEvent.findMany({
    where: {
      responseSent: true,
      flow: {
        isActive: true,
        account: {
          platform: SocialPlatform.INSTAGRAM,
          isActive: true,
        },
      },
    },
    select: {
      id: true,
      platformUserId: true,
      platformUsername: true,
      responseAt: true,
      createdAt: true,
      converted: true,
      flow: {
        select: {
          id: true,
          includeBookingLink: true,
          bookingMessage: true,
          followUpMessages: true,
          account: {
            select: {
              id: true,
              platform: true,
              platformUserId: true,
              accessToken: true,
            },
          },
          trackingLinks: {
            select: {
              fullTrackingUrl: true,
            },
            orderBy: {
              createdAt: "desc",
            },
            take: 1,
          },
        },
      },
    },
    orderBy: {
      createdAt: "asc",
    },
  })

  let sentCount = 0
  let skippedCount = 0

  for (const event of events) {
    if (event.converted) {
      skippedCount += 1
      continue
    }

    const followUps = parseFollowUpMessages(event.flow.followUpMessages)
    if (followUps.length === 0) continue

    const baseTime = event.responseAt || event.createdAt
    const windowClosesAt = new Date(baseTime.getTime() + followUpWindowMinutes * 60 * 1000)
    if (now > windowClosesAt) {
      skippedCount += 1
      continue
    }

    const inboundReplyAfterAutomation = await db.socialMediaMessage.findFirst({
      where: {
        accountId: event.flow.account.id,
        platformUserId: event.platformUserId,
        direction: "INBOUND",
        createdAt: {
          gt: baseTime,
        },
      },
      select: { id: true },
    })

    if (inboundReplyAfterAutomation) {
      skippedCount += 1
      continue
    }

    for (const [followUpIndex, followUp] of followUps.entries()) {
      const followUpMarker = buildFollowUpMessageMarker(event.id, followUpIndex)
      const existingFollowUp = await db.socialMediaMessage.findFirst({
        where: {
          accountId: event.flow.account.id,
          platformUserId: event.platformUserId,
          platformMessageId: {
            contains: followUpMarker,
          },
        },
        select: { id: true },
      })

      if (existingFollowUp) {
        continue
      }

      const dueAt = new Date(baseTime.getTime() + followUp.delayMinutes * 60 * 1000)
      if (dueAt > now) {
        continue
      }

      const content = buildAutomatedFollowUpContent({
        message: followUp.message,
        includeBookingLink: event.flow.includeBookingLink,
        bookingMessage: event.flow.bookingMessage,
        trackingLinkUrl: event.flow.trackingLinks[0]?.fullTrackingUrl || null,
      })

      if (!content) continue

      const sendResult = await sendLiveSocialMessage({
        account: {
          platform: event.flow.account.platform,
          platformUserId: event.flow.account.platformUserId,
          accessToken: event.flow.account.accessToken,
        },
        recipientPlatformUserId: event.platformUserId,
        content,
      })

      if (!sendResult.ok) {
        skippedCount += 1
        continue
      }

      await db.socialMediaMessage.create({
        data: {
          platform: SocialPlatform.INSTAGRAM,
          accountId: event.flow.account.id,
          platformUserId: event.platformUserId,
          platformUsername: event.platformUsername,
          direction: "OUTBOUND",
          content,
          isRead: true,
          isAutomated: true,
          flowId: event.flow.id,
          platformMessageId: `${followUpMarker}${sendResult.providerMessageId ? `|${sendResult.providerMessageId}` : ""}`,
        },
      })

      sentCount += 1
    }
  }

  return {
    ok: true,
    sentCount,
    skippedCount,
    scannedEvents: events.length,
    ranAt: now.toISOString(),
  }
}
