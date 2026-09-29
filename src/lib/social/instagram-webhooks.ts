import { createHmac, timingSafeEqual } from "node:crypto"
import { FlowTriggerType, Prisma, SocialPlatform } from "@prisma/client"
import { db } from "@/lib/db"
import { answerAutoStoryReply } from "@/lib/instagram-stories/replies"
import { scheduleInstagramFollowUpsForEvent } from "@/lib/social/follow-ups"
import { getProviderConfig } from "@/lib/social/oauth"
import { sendLiveSocialMessage } from "@/lib/social/live-messaging"

type InstagramWebhookPayload = {
  object?: string
  entry?: Array<{
    id?: string
    time?: number
    messaging?: Array<{
      sender?: { id?: string }
      recipient?: { id?: string }
      timestamp?: number
      message?: {
        mid?: string
        text?: string
        attachments?: Array<{ type?: string; payload?: { url?: string } }>
        reply_to?: { mid?: string; story?: { id?: string; url?: string } }
      }
      reaction?: { emoji?: string }
      referral?: { source?: string; type?: string; ad_id?: string }
    }>
    changes?: Array<{
      field?: string
      value?: {
        id?: string
        text?: string
        from?: { id?: string; username?: string }
        media?: { id?: string }
      }
    }>
  }>
}

type InstagramWebhookEntry = NonNullable<InstagramWebhookPayload["entry"]>[number]
type InstagramWebhookMessagingEvent = NonNullable<InstagramWebhookEntry["messaging"]>[number]
type InstagramWebhookChange = NonNullable<InstagramWebhookEntry["changes"]>[number]

type NormalizedInstagramEvent = {
  accountPlatformUserId: string
  platformUserId: string
  platformUsername: string | null
  profilePicture: string | null
  triggerType: FlowTriggerType
  triggerContent: string | null
  platformEventId: string | null
  createdAt: Date
  shouldCreateInboundMessage: boolean
  postId: string | null
  storyId?: string | null
}

function normalizeKeyword(keyword: string) {
  return keyword.trim().toLowerCase()
}

function isReactionLikeText(content: string | null | undefined) {
  const text = String(content || "").trim()
  if (!text) return false
  if (/[\p{L}\p{N}]/u.test(text)) return false
  return /[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Symbol}]/u.test(text)
}

function flowMatchesKeyword(flow: { triggerKeywords: string[] }, content: string | null) {
  const keywords = flow.triggerKeywords.map(normalizeKeyword).filter(Boolean)
  if (keywords.length === 0) return true
  const normalizedContent = String(content || "").trim().toLowerCase()
  if (!normalizedContent) return false
  return keywords.some((keyword) => normalizedContent.includes(keyword))
}

function buildAutomatedResponseMessage(flow: {
  responseMessage: string
  includeBookingLink: boolean
  bookingMessage: string | null
  trackingLinks: Array<{ fullTrackingUrl: string }>
}) {
  const parts = [flow.responseMessage.trim()].filter(Boolean)

  if (flow.includeBookingLink) {
    const trackingLink = flow.trackingLinks[0]?.fullTrackingUrl
    if (trackingLink) {
      if (flow.bookingMessage?.trim()) {
        parts.push(flow.bookingMessage.trim())
      }
      parts.push(trackingLink)
    }
  }

  return parts.join("\n\n").trim()
}

function buildSignatureDigest(appSecret: string, rawBody: string) {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`
}

export function validateInstagramWebhookSignature(signatureHeader: string | null, rawBody: string) {
  const appSecret = getProviderConfig("INSTAGRAM").clientSecret
  if (!appSecret || !signatureHeader) return false

  const expectedSignature = buildSignatureDigest(appSecret, rawBody)
  const signatureBuffer = Buffer.from(signatureHeader, "utf8")
  const expectedBuffer = Buffer.from(expectedSignature, "utf8")

  return (
    signatureBuffer.length === expectedBuffer.length &&
    timingSafeEqual(signatureBuffer, expectedBuffer)
  )
}

export function getInstagramWebhookVerifyToken() {
  return process.env.SOCIAL_INSTAGRAM_WEBHOOK_VERIFY_TOKEN || ""
}

function normalizeMessagingEvent(entryId: string | undefined, messaging: InstagramWebhookMessagingEvent) {
  const accountPlatformUserId = String(messaging.recipient?.id || entryId || "").trim()
  const platformUserId = String(messaging.sender?.id || "").trim()
  const createdAt = new Date(Number(messaging.timestamp || Date.now()))

  if (!accountPlatformUserId || !platformUserId) return null

  if (messaging.referral?.ad_id || messaging.referral?.source === "ADS") {
    return {
      accountPlatformUserId,
      platformUserId,
      platformUsername: null,
      profilePicture: null,
      triggerType: FlowTriggerType.CLICK_TO_MESSAGE_AD,
      triggerContent: messaging.message?.text || messaging.referral?.type || null,
      platformEventId: messaging.message?.mid || null,
      createdAt,
      shouldCreateInboundMessage: Boolean(messaging.message?.text?.trim()),
      postId: null,
    } satisfies NormalizedInstagramEvent
  }

  if (messaging.reaction?.emoji) {
    return {
      accountPlatformUserId,
      platformUserId,
      platformUsername: null,
      profilePicture: null,
      triggerType: FlowTriggerType.STORY_REACTION,
      triggerContent: messaging.reaction.emoji,
      platformEventId: messaging.message?.mid || null,
      createdAt,
      shouldCreateInboundMessage: false,
      postId: null,
    } satisfies NormalizedInstagramEvent
  }

  if (messaging.message?.text?.trim()) {
    const text = messaging.message.text.trim()
    const isStoryReply = Boolean(messaging.message.reply_to)
    const treatAsReaction = isStoryReply && isReactionLikeText(text)

    return {
      accountPlatformUserId,
      platformUserId,
      platformUsername: null,
      profilePicture: null,
      triggerType: treatAsReaction
        ? FlowTriggerType.STORY_REACTION
        : isStoryReply
          ? FlowTriggerType.STORY_REPLY
          : FlowTriggerType.INBOUND_DM_KEYWORD,
      triggerContent: text,
      platformEventId: messaging.message.mid || null,
      createdAt,
      shouldCreateInboundMessage: true,
      postId: null,
      storyId: String(messaging.message.reply_to?.story?.id || "").trim() || null,
    } satisfies NormalizedInstagramEvent
  }

  return null
}

function normalizeCommentChange(entryId: string | undefined, change: InstagramWebhookChange) {
  const triggerContent = String(change.value?.text || "").trim()
  const platformUserId = String(change.value?.from?.id || "").trim()
  const accountPlatformUserId = String(entryId || "").trim()

  if (!accountPlatformUserId || !platformUserId || !triggerContent) return null

  return {
    accountPlatformUserId,
    platformUserId,
    platformUsername: change.value?.from?.username || null,
    profilePicture: null,
    triggerType: FlowTriggerType.COMMENT_KEYWORD,
    triggerContent,
    platformEventId: String(change.value?.id || "").trim() || null,
    createdAt: new Date(),
    shouldCreateInboundMessage: false,
    postId: String(change.value?.media?.id || "").trim() || null,
  } satisfies NormalizedInstagramEvent
}

function normalizeInstagramEvents(payload: InstagramWebhookPayload) {
  const events: NormalizedInstagramEvent[] = []

  for (const entry of payload.entry || []) {
    for (const messaging of entry.messaging || []) {
      const event = normalizeMessagingEvent(entry.id, messaging)
      if (event) {
        events.push(event)
      } else if (messaging.message || messaging.reaction || messaging.referral) {
        console.warn("[Instagram webhook] Unhandled messaging event shape", {
          entryId: entry.id || null,
          senderId: messaging.sender?.id || null,
          recipientId: messaging.recipient?.id || null,
          hasText: Boolean(messaging.message?.text),
          hasReplyTo: Boolean(messaging.message?.reply_to),
          hasAttachments: Boolean(messaging.message?.attachments?.length),
          hasReaction: Boolean(messaging.reaction?.emoji),
          referralSource: messaging.referral?.source || null,
          referralType: messaging.referral?.type || null,
        })
      }
    }

    for (const change of entry.changes || []) {
      const field = String(change.field || "").trim().toLowerCase()
      if (field !== "comments") {
        if (field) {
          console.warn("[Instagram webhook] Unhandled change field", {
            entryId: entry.id || null,
            field,
            hasText: Boolean(change.value?.text),
            senderId: change.value?.from?.id || null,
            senderUsername: change.value?.from?.username || null,
            mediaId: change.value?.media?.id || null,
          })
        }
        continue
      }
      const event = normalizeCommentChange(entry.id, change)
      if (event) events.push(event)
    }
  }

  return events
}

function isMissingPlatformEventIdColumn(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2022" &&
    String(error.message || "").includes("SocialMediaFlowEvent.platformEventId")
  )
}

async function findExistingFlowEventByPlatformEventId(platformEventId: string) {
  try {
    return await db.socialMediaFlowEvent.findFirst({
      where: { platformEventId },
      select: { id: true },
    })
  } catch (error) {
    if (isMissingPlatformEventIdColumn(error)) {
      return null
    }
    throw error
  }
}

async function createFlowEventWithSchemaFallback(input: {
  flowId: string
  platformEventId: string | null
  platformUserId: string
  platformUsername: string | null
  triggerContent: string | null
  triggerType: FlowTriggerType
  responseSent: boolean
  responseAt: Date | null
}) {
  try {
    return await db.socialMediaFlowEvent.create({
      data: {
        flowId: input.flowId,
        platformEventId: input.platformEventId,
        platformUserId: input.platformUserId,
        platformUsername: input.platformUsername,
        triggerContent: input.triggerContent,
        triggerType: input.triggerType,
        responseSent: input.responseSent,
        responseAt: input.responseAt,
      },
    })
  } catch (error) {
    if (!isMissingPlatformEventIdColumn(error)) {
      throw error
    }

    return db.socialMediaFlowEvent.create({
      data: {
        flowId: input.flowId,
        platformUserId: input.platformUserId,
        platformUsername: input.platformUsername,
        triggerContent: input.triggerContent,
        triggerType: input.triggerType,
        responseSent: input.responseSent,
        responseAt: input.responseAt,
      },
    })
  }
}

async function createInboundMessageIfNeeded(accountId: string, event: NormalizedInstagramEvent) {
  if (!event.shouldCreateInboundMessage || !event.triggerContent) return { created: false, duplicate: false }

  if (event.platformEventId) {
    const existingMessage = await db.socialMediaMessage.findFirst({
      where: {
        accountId,
        platformMessageId: event.platformEventId,
      },
      select: { id: true },
    })

    if (existingMessage) {
      return { created: false, duplicate: true }
    }
  }

  await db.socialMediaMessage.create({
    data: {
      platform: SocialPlatform.INSTAGRAM,
      accountId,
      platformUserId: event.platformUserId,
      platformUsername: event.platformUsername,
      profilePicture: event.profilePicture,
      direction: "INBOUND",
      content: event.triggerContent,
      isRead: false,
      platformMessageId: event.platformEventId,
      createdAt: event.createdAt,
    },
  })

  return { created: true, duplicate: false }
}

async function processInstagramFlow(account: {
  id: string
  platformUserId: string
  accessToken: string
}, event: NormalizedInstagramEvent) {
  const candidateFlows = await db.socialMediaFlow.findMany({
    where: {
      accountId: account.id,
      isActive: true,
      triggerType: event.triggerType,
    },
    select: {
      id: true,
      triggerType: true,
      triggerKeywords: true,
      responseMessage: true,
      followUpMessages: true,
      includeBookingLink: true,
      bookingMessage: true,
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
    orderBy: {
      updatedAt: "desc",
    },
  })

  const matchedFlow = candidateFlows.find((flow) => flowMatchesKeyword(flow, event.triggerContent))
  if (!matchedFlow) {
    return { matchedFlowId: null, responseSent: false }
  }

  const existingAutomatedReply = await db.socialMediaMessage.findFirst({
    where: {
      accountId: account.id,
      platformUserId: event.platformUserId,
      flowId: matchedFlow.id,
      direction: "OUTBOUND",
      isAutomated: true,
    },
    select: { id: true },
  })

  if (existingAutomatedReply) {
    return { matchedFlowId: matchedFlow.id, responseSent: false }
  }

  const responseContent = buildAutomatedResponseMessage(matchedFlow)
  let responseSent = false
  let providerMessageId: string | null = null
  const responseAt = new Date()
  let flowEventId: string | null = null

  if (responseContent) {
    const sendResult = await sendLiveSocialMessage({
      account: {
        platform: SocialPlatform.INSTAGRAM,
        platformUserId: account.platformUserId,
        accessToken: account.accessToken,
      },
      recipientPlatformUserId: event.platformUserId,
      content: responseContent,
    })

    if (sendResult.ok) {
      responseSent = true
      providerMessageId = sendResult.providerMessageId

      await db.socialMediaMessage.create({
        data: {
          platform: SocialPlatform.INSTAGRAM,
          accountId: account.id,
          platformUserId: event.platformUserId,
          platformUsername: event.platformUsername,
          profilePicture: event.profilePicture,
          direction: "OUTBOUND",
          content: responseContent,
          isRead: true,
          isAutomated: true,
          flowId: matchedFlow.id,
          platformMessageId: providerMessageId,
          createdAt: responseAt,
        },
      })
    }
  }

  try {
    const flowEvent = await createFlowEventWithSchemaFallback({
      flowId: matchedFlow.id,
      platformEventId: event.platformEventId,
      platformUserId: event.platformUserId,
      platformUsername: event.platformUsername,
      triggerContent: event.triggerContent,
      triggerType: event.triggerType,
      responseSent,
      responseAt: responseSent ? responseAt : null,
    })
    flowEventId = flowEvent.id
  } catch (error) {
    console.error("Failed to persist Instagram flow event:", error)
  }

  await db.socialMediaFlow.update({
    where: { id: matchedFlow.id },
    data: {
      totalTriggered: { increment: 1 },
      ...(responseSent ? { totalResponded: { increment: 1 } } : {}),
    },
  })

  if (responseSent) {
    const scheduleResult = await scheduleInstagramFollowUpsForEvent({
      eventId: flowEventId,
      flowId: matchedFlow.id,
      accountId: account.id,
      platformUserId: event.platformUserId,
      platformUsername: event.platformUsername,
      baseTime: responseAt,
      includeBookingLink: matchedFlow.includeBookingLink,
      bookingMessage: matchedFlow.bookingMessage,
      trackingLinkUrl: matchedFlow.trackingLinks[0]?.fullTrackingUrl || null,
      followUpMessages: matchedFlow.followUpMessages,
    })

    if (scheduleResult.failedCount > 0) {
      console.error("Failed to schedule one or more Instagram follow-ups:", scheduleResult.failures)
    }
  }

  return {
    matchedFlowId: matchedFlow.id,
    responseSent,
  }
}

export async function processInstagramWebhookPayload(payload: InstagramWebhookPayload) {
  const events = normalizeInstagramEvents(payload)
  const results: Array<{
    accountPlatformUserId: string
    platformUserId: string
    triggerType: FlowTriggerType
    matchedFlowId: string | null
    responseSent: boolean
  }> = []

  for (const event of events) {
    if (event.platformEventId) {
      const existingEvent = await findExistingFlowEventByPlatformEventId(event.platformEventId)

      if (existingEvent) {
        continue
      }
    }

    const account = await db.socialMediaAccount.findFirst({
      where: {
        platform: SocialPlatform.INSTAGRAM,
        platformUserId: event.accountPlatformUserId,
        isActive: true,
      },
      select: {
        id: true,
        platformUserId: true,
        accessToken: true,
      },
    })

    if (!account) {
      continue
    }

    const inboundMessageResult = await createInboundMessageIfNeeded(account.id, event)
    if (inboundMessageResult.duplicate) {
      continue
    }

    // A reply to one of CURRENT's auto stories (words or just an emoji) gets that class's booking link instead of a flow.
    if (
      event.storyId &&
      (event.triggerType === FlowTriggerType.STORY_REPLY || event.triggerType === FlowTriggerType.STORY_REACTION) &&
      (await answerAutoStoryReply({ account, storyId: event.storyId, platformUserId: event.platformUserId, platformUsername: event.platformUsername }))
    ) {
      results.push({
        accountPlatformUserId: event.accountPlatformUserId,
        platformUserId: event.platformUserId,
        triggerType: event.triggerType,
        matchedFlowId: null,
        responseSent: true,
      })
      continue
    }

    const flowResult = await processInstagramFlow(account, event)

    results.push({
      accountPlatformUserId: event.accountPlatformUserId,
      platformUserId: event.platformUserId,
      triggerType: event.triggerType,
      matchedFlowId: flowResult.matchedFlowId,
      responseSent: flowResult.responseSent,
    })
  }

  return {
    received: true,
    processedEvents: results.length,
    results,
  }
}
