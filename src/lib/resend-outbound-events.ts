import {
  CampaignDeliveryStatus,
  MessageStatus,
  Prisma,
} from "@prisma/client"
import { db } from "@/lib/db"
import { recordEmailLinkClick, type EmailLinkClickTarget } from "@/lib/marketing/email-link-clicks"
import { repairEmailComplaintBlock } from "@/lib/email-complaint-repair"

const RESEND_OUTBOUND_EMAIL_EVENTS = new Set([
  "email.scheduled",
  "email.sent",
  "email.delivered",
  "email.delivery_delayed",
  "email.opened",
  "email.clicked",
  "email.bounced",
  "email.complained",
  "email.failed",
  "email.suppressed",
])

type ResendOutboundEmailEventType =
  | "email.scheduled"
  | "email.sent"
  | "email.delivered"
  | "email.delivery_delayed"
  | "email.opened"
  | "email.clicked"
  | "email.bounced"
  | "email.complained"
  | "email.failed"
  | "email.suppressed"

interface ParsedResendOutboundEmailEvent {
  type: ResendOutboundEmailEventType
  emailId: string
  occurredAt: Date
  recipients: string[]
  tags: Record<string, string>
  failureReason: string | null
  // Only on email.clicked: which link, and when the provider saw the click.
  click: { link: string; clickedAt: Date } | null
}

interface CampaignDeliveryLookup {
  id: string
  status: CampaignDeliveryStatus
  campaignId: string
  studioId: string
  clientId: string
  messageId: string | null
  providerMessageId: string | null
  toAddress: string
}

export interface ResendOutboundEventResult {
  handled: boolean
  reason?: string
  campaignId?: string
}

type DeliveryTimestampField =
  | "processedAt"
  | "sentAt"
  | "deliveredAt"
  | "openedAt"
  | "clickedAt"
  | "failedAt"
  | "bouncedAt"
  | "complainedAt"

type MessageTimestampField = "sentAt" | "deliveredAt" | "openedAt" | "clickedAt"

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function readTags(value: unknown): Record<string, string> {
  if (Array.isArray(value)) {
    const tags: Record<string, string> = {}
    for (const entry of value) {
      const record = asRecord(entry)
      const name = readString(record?.name)
      const tagValue = readString(record?.value)
      if (name && tagValue) tags[name] = tagValue
    }
    return tags
  }

  const record = asRecord(value)
  if (!record) return {}

  return Object.fromEntries(
    Object.entries(record).filter((entry): entry is [string, string] => typeof entry[1] === "string")
  )
}

function extractEmailAddress(value: string): string {
  const bracketed = value.match(/<([^<>]+)>/)
  return (bracketed?.[1] || value).trim().toLowerCase()
}

function eventFailureReason(type: ResendOutboundEmailEventType, data: Record<string, unknown>): string | null {
  if (type === "email.complained") return "Recipient reported this email as spam"
  if (type === "email.suppressed") return "Email was suppressed by the provider"

  const detail = asRecord(type === "email.bounced" ? data.bounce : data.failed)
  const message = readString(detail?.message) || readString(detail?.reason)
  const subtype = readString(detail?.subType) || readString(detail?.type)
  const diagnosticCodes =
    readString(detail?.diagnosticCode) ||
    (Array.isArray(detail?.diagnosticCode)
      ? detail.diagnosticCode.filter((value): value is string => typeof value === "string").join(", ")
      : null)

  const parts = [message, subtype, diagnosticCodes].filter(Boolean)
  if (parts.length > 0) return parts.join(" — ").slice(0, 4000)
  if (type === "email.bounced") return "Recipient server rejected this email"
  if (type === "email.failed") return "Email provider could not deliver this email"
  return null
}

function parseEvent(payload: unknown): ParsedResendOutboundEmailEvent | null {
  const event = asRecord(payload)
  const type = readString(event?.type)
  if (!type || !RESEND_OUTBOUND_EMAIL_EVENTS.has(type)) return null

  const data = asRecord(event?.data)
  const emailId = readString(data?.email_id)
  if (!data || !emailId) return null

  const rawRecipients = Array.isArray(data.to) ? data.to : data.to ? [data.to] : []
  const recipients = rawRecipients
    .filter((value): value is string => typeof value === "string")
    .map(extractEmailAddress)
    .filter(Boolean)

  const timestamp = readString(event?.created_at) || readString(data.created_at)
  const parsedTimestamp = timestamp ? new Date(timestamp) : new Date()
  const occurredAt = Number.isNaN(parsedTimestamp.getTime()) ? new Date() : parsedTimestamp
  const eventType = type as ResendOutboundEmailEventType

  return {
    type: eventType,
    emailId,
    occurredAt,
    recipients,
    tags: readTags(data.tags),
    failureReason: eventFailureReason(eventType, data),
    click: eventType === "email.clicked" ? readClick(data, occurredAt) : null,
  }
}

function readClick(data: Record<string, unknown>, occurredAt: Date) {
  const click = asRecord(data.click)
  const link = readString(click?.link)
  if (!link) return null
  const clickTimestamp = readString(click?.timestamp)
  const parsed = clickTimestamp ? new Date(clickTimestamp) : occurredAt
  return { link, clickedAt: Number.isNaN(parsed.getTime()) ? occurredAt : parsed }
}

export function isResendOutboundEmailEvent(payload: unknown): boolean {
  const event = asRecord(payload)
  const type = readString(event?.type)
  return !!type && RESEND_OUTBOUND_EMAIL_EVENTS.has(type)
}

function deliveryStatusForEvent(type: ResendOutboundEmailEventType): CampaignDeliveryStatus | null {
  switch (type) {
    case "email.sent":
    case "email.delivery_delayed":
      return CampaignDeliveryStatus.SENT
    case "email.delivered":
      return CampaignDeliveryStatus.DELIVERED
    case "email.opened":
      return CampaignDeliveryStatus.OPENED
    case "email.clicked":
      return CampaignDeliveryStatus.CLICKED
    case "email.bounced":
      return CampaignDeliveryStatus.BOUNCED
    case "email.complained":
      return CampaignDeliveryStatus.COMPLAINED
    case "email.failed":
    case "email.suppressed":
      return CampaignDeliveryStatus.FAILED
    default:
      return null
  }
}

function allowedDeliveryStatuses(next: CampaignDeliveryStatus): CampaignDeliveryStatus[] {
  const pending = [CampaignDeliveryStatus.PENDING, CampaignDeliveryStatus.PROCESSING]
  const sent = [...pending, CampaignDeliveryStatus.SENT]
  const delivered = [...sent, CampaignDeliveryStatus.DELIVERED]
  const opened = [...delivered, CampaignDeliveryStatus.OPENED]
  const clicked = [...opened, CampaignDeliveryStatus.CLICKED]

  switch (next) {
    case CampaignDeliveryStatus.SENT:
      return pending
    case CampaignDeliveryStatus.DELIVERED:
      return sent
    case CampaignDeliveryStatus.OPENED:
      return delivered
    case CampaignDeliveryStatus.CLICKED:
      return opened
    case CampaignDeliveryStatus.FAILED:
      return sent
    case CampaignDeliveryStatus.BOUNCED:
      return [...sent, CampaignDeliveryStatus.FAILED]
    case CampaignDeliveryStatus.COMPLAINED:
      return [...clicked, CampaignDeliveryStatus.FAILED, CampaignDeliveryStatus.BOUNCED]
    default:
      return []
  }
}

function messageStatusForEvent(type: ResendOutboundEmailEventType): MessageStatus | null {
  switch (type) {
    case "email.sent":
    case "email.delivery_delayed":
      return MessageStatus.SENT
    case "email.delivered":
      return MessageStatus.DELIVERED
    case "email.opened":
      return MessageStatus.OPENED
    case "email.clicked":
      return MessageStatus.CLICKED
    case "email.bounced":
      return MessageStatus.BOUNCED
    case "email.complained":
    case "email.failed":
    case "email.suppressed":
      return MessageStatus.FAILED
    default:
      return null
  }
}

function allowedMessageStatuses(next: MessageStatus): MessageStatus[] {
  const queued = [MessageStatus.DRAFT, MessageStatus.QUEUED]
  const sent = [...queued, MessageStatus.SENT]
  const delivered = [...sent, MessageStatus.DELIVERED]
  const opened = [...delivered, MessageStatus.OPENED]

  switch (next) {
    case MessageStatus.SENT:
      return queued
    case MessageStatus.DELIVERED:
      return sent
    case MessageStatus.OPENED:
      return delivered
    case MessageStatus.CLICKED:
      return opened
    case MessageStatus.FAILED:
      return sent
    case MessageStatus.BOUNCED:
      return [...sent, MessageStatus.FAILED]
    default:
      return []
  }
}

function isSuccessfulDeliveryStatus(status: CampaignDeliveryStatus | null): boolean {
  return (
    status === CampaignDeliveryStatus.SENT ||
    status === CampaignDeliveryStatus.DELIVERED ||
    status === CampaignDeliveryStatus.OPENED ||
    status === CampaignDeliveryStatus.CLICKED
  )
}

function messageStatusForSuccessfulDelivery(
  status: CampaignDeliveryStatus
): MessageStatus | null {
  switch (status) {
    case CampaignDeliveryStatus.SENT:
      return MessageStatus.SENT
    case CampaignDeliveryStatus.DELIVERED:
      return MessageStatus.DELIVERED
    case CampaignDeliveryStatus.OPENED:
      return MessageStatus.OPENED
    case CampaignDeliveryStatus.CLICKED:
      return MessageStatus.CLICKED
    default:
      return null
  }
}

function deliveryTimestampFields(type: ResendOutboundEmailEventType): DeliveryTimestampField[] {
  switch (type) {
    case "email.sent":
    case "email.delivery_delayed":
      return ["processedAt", "sentAt"]
    case "email.delivered":
      return ["processedAt", "sentAt", "deliveredAt"]
    case "email.opened":
      return ["processedAt", "sentAt", "deliveredAt", "openedAt"]
    case "email.clicked":
      return ["processedAt", "sentAt", "deliveredAt", "openedAt", "clickedAt"]
    case "email.bounced":
      return ["processedAt", "sentAt", "bouncedAt"]
    case "email.complained":
      return ["processedAt", "sentAt", "complainedAt"]
    case "email.failed":
    case "email.suppressed":
      return ["processedAt", "sentAt", "failedAt"]
    default:
      return []
  }
}

function messageTimestampFields(type: ResendOutboundEmailEventType): MessageTimestampField[] {
  switch (type) {
    case "email.sent":
    case "email.delivery_delayed":
    case "email.failed":
    case "email.suppressed":
    case "email.bounced":
    case "email.complained":
      return ["sentAt"]
    case "email.delivered":
      return ["sentAt", "deliveredAt"]
    case "email.opened":
      return ["sentAt", "deliveredAt", "openedAt"]
    case "email.clicked":
      return ["sentAt", "deliveredAt", "openedAt", "clickedAt"]
    default:
      return []
  }
}

async function setEarliestDeliveryTimestamp(
  tx: Prisma.TransactionClient,
  deliveryId: string,
  field: DeliveryTimestampField,
  occurredAt: Date
) {
  await tx.campaignDelivery.updateMany({
    where: {
      id: deliveryId,
      OR: [{ [field]: null }, { [field]: { gt: occurredAt } }],
    } as Prisma.CampaignDeliveryWhereInput,
    data: { [field]: occurredAt } as Prisma.CampaignDeliveryUpdateManyMutationInput,
  })
}

async function setEarliestMessageTimestamp(
  tx: Prisma.TransactionClient,
  where: Prisma.MessageWhereInput,
  field: MessageTimestampField,
  occurredAt: Date
) {
  await tx.message.updateMany({
    where: {
      AND: [where, { OR: [{ [field]: null }, { [field]: { gt: occurredAt } }] }],
    } as Prisma.MessageWhereInput,
    data: { [field]: occurredAt } as Prisma.MessageUpdateManyMutationInput,
  })
}

async function updateMessageLifecycle(
  tx: Prisma.TransactionClient,
  where: Prisma.MessageWhereInput,
  event: ParsedResendOutboundEmailEvent
) {
  const nextStatus = messageStatusForEvent(event.type)
  if (nextStatus) {
    await tx.message.updateMany({
      where: {
        AND: [where, { status: { in: allowedMessageStatuses(nextStatus) } }],
      },
      data: {
        status: nextStatus,
        ...(event.failureReason ? { failedReason: event.failureReason } : {}),
      },
    })
  }

  for (const field of messageTimestampFields(event.type)) {
    await setEarliestMessageTimestamp(tx, where, field, event.occurredAt)
  }
}

async function recomputeCampaignCounts(tx: Prisma.TransactionClient, campaignId: string) {
  const [totalRecipients, sentCount, deliveredCount, openedCount, clickedCount, failedCount, skippedCount] =
    await Promise.all([
      tx.campaignDelivery.count({ where: { campaignId } }),
      tx.campaignDelivery.count({ where: { campaignId, sentAt: { not: null } } }),
      tx.campaignDelivery.count({ where: { campaignId, deliveredAt: { not: null } } }),
      tx.campaignDelivery.count({ where: { campaignId, openedAt: { not: null } } }),
      tx.campaignDelivery.count({ where: { campaignId, clickedAt: { not: null } } }),
      tx.campaignDelivery.count({
        where: {
          campaignId,
          status: {
            in: [
              CampaignDeliveryStatus.FAILED,
              CampaignDeliveryStatus.BOUNCED,
              CampaignDeliveryStatus.COMPLAINED,
            ],
          },
        },
      }),
      tx.campaignDelivery.count({
        where: { campaignId, status: CampaignDeliveryStatus.SKIPPED },
      }),
    ])

  await tx.campaign.update({
    where: { id: campaignId },
    data: {
      totalRecipients,
      sentCount,
      deliveredCount,
      openedCount,
      clickedCount,
      failedCount,
      skippedCount,
    },
  })
}

/**
 * Automation emails have no delivery row, so their opens and clicks live on the
 * Message. Recount from there (rather than increment) so a repeated or
 * out-of-order event can never double count, and lock the row like campaigns do.
 */
async function recomputeAutomationEngagementCounts(tx: Prisma.TransactionClient, automationId: string) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Automation" WHERE id = ${automationId} FOR UPDATE`)
  const sentByAutomation = { automationId, channel: "EMAIL" as const, direction: "OUTBOUND" as const }
  const [totalOpened, totalClicked] = await Promise.all([
    tx.message.count({ where: { ...sentByAutomation, openedAt: { not: null } } }),
    tx.message.count({ where: { ...sentByAutomation, clickedAt: { not: null } } }),
  ])
  await tx.automation.updateMany({
    where: { id: automationId },
    data: { totalOpened, totalClicked },
  })
}

export async function handleResendOutboundEmailEvent(
  payload: unknown
): Promise<ResendOutboundEventResult> {
  const event = parseEvent(payload)
  if (!event) return { handled: false, reason: "invalid_event" }

  // Filled in by the transaction when the event was matched to one of our
  // emails; the click itself is stored afterwards, outside the transaction.
  const clicked: { target: EmailLinkClickTarget | null } = { target: null }

  const result = await db.$transaction(async (tx): Promise<ResendOutboundEventResult> => {
    let lockedCampaignId: string | null = null
    const lockCampaign = async (campaignId: string) => {
      if (lockedCampaignId === campaignId) return
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`)
      lockedCampaignId = campaignId
    }

    let delivery: CampaignDeliveryLookup | null = await tx.campaignDelivery.findUnique({
      where: { providerMessageId: event.emailId },
      select: {
        id: true,
        status: true,
        campaignId: true,
        studioId: true,
        clientId: true,
        messageId: true,
        providerMessageId: true,
        toAddress: true,
      },
    })

    // A provider can emit a webhook immediately after accepting the send. Recover
    // that narrow race from signed, server-generated tags when the provider id has
    // not yet been persisted on the delivery row.
    if (!delivery && event.tags.kind === "campaign") {
      const taggedDeliveryId = event.tags.delivery_id
      const taggedCampaignId = event.tags.campaign_id
      const taggedClientId = event.tags.client_id

      let candidate: CampaignDeliveryLookup | null = null
      if (taggedDeliveryId) {
        candidate = await tx.campaignDelivery.findUnique({
          where: { id: taggedDeliveryId },
          select: {
            id: true,
            status: true,
            campaignId: true,
            studioId: true,
            clientId: true,
            messageId: true,
            providerMessageId: true,
            toAddress: true,
          },
        })
      } else if (taggedCampaignId && taggedClientId) {
        candidate = await tx.campaignDelivery.findUnique({
          where: {
            campaignId_clientId: {
              campaignId: taggedCampaignId,
              clientId: taggedClientId,
            },
          },
          select: {
            id: true,
            status: true,
            campaignId: true,
            studioId: true,
            clientId: true,
            messageId: true,
            providerMessageId: true,
            toAddress: true,
          },
        })
      }

      const tagsMatch =
        !!candidate &&
        (!taggedDeliveryId || candidate.id === taggedDeliveryId) &&
        (!taggedCampaignId || candidate.campaignId === taggedCampaignId) &&
        (!taggedClientId || candidate.clientId === taggedClientId)
      const recipientMatches =
        !!candidate &&
        (event.recipients.length === 0 ||
          event.recipients.includes(extractEmailAddress(candidate.toAddress)))

      if (candidate && !tagsMatch) {
        return { handled: false, reason: "tag_mismatch", campaignId: candidate.campaignId }
      }
      if (candidate && !recipientMatches) {
        return { handled: false, reason: "recipient_mismatch", campaignId: candidate.campaignId }
      }
      if (candidate?.providerMessageId && candidate.providerMessageId !== event.emailId) {
        return {
          handled: false,
          reason: "provider_message_mismatch",
          campaignId: candidate.campaignId,
        }
      }
      if (candidate && (!candidate.providerMessageId || candidate.providerMessageId === event.emailId)) {
        // Keep the same Campaign -> Delivery lock order as campaign workers.
        await lockCampaign(candidate.campaignId)
        const claimed = await tx.campaignDelivery.updateMany({
          where: {
            id: candidate.id,
            OR: [{ providerMessageId: null }, { providerMessageId: event.emailId }],
          },
          data: { providerMessageId: event.emailId },
        })
        if (claimed.count === 1) delivery = { ...candidate, providerMessageId: event.emailId }
      }
    }

    if (!delivery) {
      const message = await tx.message.findFirst({
        where: { externalId: event.emailId, channel: "EMAIL", direction: "OUTBOUND" },
        select: { id: true, studioId: true, clientId: true, campaignId: true, automationId: true },
      })
      if (message) {
        if (message.campaignId) await lockCampaign(message.campaignId)
        await updateMessageLifecycle(tx, { id: message.id }, event)
        if (message.automationId && (event.type === "email.opened" || event.type === "email.clicked")) {
          await recomputeAutomationEngagementCounts(tx, message.automationId)
        }
        clicked.target = {
          studioId: message.studioId,
          messageId: message.id,
          clientId: message.clientId,
          campaignId: message.campaignId,
          automationId: message.automationId,
        }
        if (event.type === "email.complained" && message.clientId) {
          await tx.client.updateMany({
            where: {
              id: message.clientId,
              studioId: message.studioId,
              marketingEmailOptIn: true,
            },
            data: {
              marketingEmailOptIn: false,
              marketingConsentSource: "EMAIL_COMPLAINT",
              marketingConsentUpdatedAt: new Date(),
            },
          })
        }
        return { handled: true, reason: "message_only" }
      }

      return {
        handled: false,
        reason: event.tags.kind === "campaign" ? "campaign_delivery_not_found" : "untracked_email",
        ...(event.tags.campaign_id ? { campaignId: event.tags.campaign_id } : {}),
      }
    }

    if (
      event.recipients.length > 0 &&
      !event.recipients.includes(extractEmailAddress(delivery.toAddress))
    ) {
      return { handled: false, reason: "recipient_mismatch", campaignId: delivery.campaignId }
    }
    if (
      (event.tags.campaign_id && event.tags.campaign_id !== delivery.campaignId) ||
      (event.tags.client_id && event.tags.client_id !== delivery.clientId) ||
      (event.tags.delivery_id && event.tags.delivery_id !== delivery.id)
    ) {
      return { handled: false, reason: "tag_mismatch", campaignId: delivery.campaignId }
    }

    // Serialize per campaign. This makes the following recomputed counters safe
    // when several provider events arrive concurrently or out of order.
    if (lockedCampaignId !== delivery.campaignId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Campaign" WHERE id = ${delivery.campaignId} FOR UPDATE`
      )
      lockedCampaignId = delivery.campaignId
    }

    const lockedDeliveries = await tx.$queryRaw<Array<{
      status: CampaignDeliveryStatus
      messageId: string | null
      providerMessageId: string | null
    }>>(Prisma.sql`
      SELECT status, "messageId", "providerMessageId"
      FROM "CampaignDelivery"
      WHERE id = ${delivery.id}
      FOR UPDATE
    `)
    const lockedDelivery = lockedDeliveries[0]
    if (!lockedDelivery) {
      return {
        handled: false,
        reason: "campaign_delivery_not_found",
        campaignId: delivery.campaignId,
      }
    }
    if (lockedDelivery.providerMessageId !== event.emailId) {
      return {
        handled: false,
        reason: "provider_message_mismatch",
        campaignId: delivery.campaignId,
      }
    }
    delivery = {
      ...delivery,
      status: lockedDelivery.status,
      messageId: lockedDelivery.messageId,
      providerMessageId: lockedDelivery.providerMessageId,
    }

    const nextStatus = deliveryStatusForEvent(event.type)
    let currentDeliveryStatus = delivery.status
    if (nextStatus) {
      const transition = await tx.campaignDelivery.updateMany({
        where: {
          id: delivery.id,
          status: { in: allowedDeliveryStatuses(nextStatus) },
        },
        data: {
          status: nextStatus,
          ...(event.failureReason ? { error: event.failureReason } : {}),
        },
      })
      if (transition.count === 1) currentDeliveryStatus = nextStatus
    }

    for (const field of deliveryTimestampFields(event.type)) {
      await setEarliestDeliveryTimestamp(tx, delivery.id, field, event.occurredAt)
    }

    let messageWhere: Prisma.MessageWhereInput
    if (delivery.messageId) {
      const linkedMessageIdentity: Prisma.MessageWhereInput = {
        id: delivery.messageId,
        campaignId: delivery.campaignId,
        studioId: delivery.studioId,
        channel: "EMAIL",
        direction: "OUTBOUND",
      }
      // The signed event has already been matched to this locked Delivery.
      // Repair the narrow send/webhook race without overwriting a different
      // provider id that may indicate a corrupt or mismatched Message link.
      await tx.message.updateMany({
        where: { AND: [linkedMessageIdentity, { externalId: null }] },
        data: { externalId: event.emailId },
      })
      messageWhere = {
        AND: [linkedMessageIdentity, { externalId: event.emailId }],
      }
    } else {
      messageWhere = {
        externalId: event.emailId,
        campaignId: delivery.campaignId,
        channel: "EMAIL",
        direction: "OUTBOUND",
      }
    }

    const successEvent = nextStatus !== null && isSuccessfulDeliveryStatus(nextStatus)
    const deliveryIsSuccessful = isSuccessfulDeliveryStatus(currentDeliveryStatus)
    if (!successEvent || deliveryIsSuccessful) {
      if (successEvent && delivery.messageId) {
        const repairedStatus = messageStatusForSuccessfulDelivery(currentDeliveryStatus)
        if (repairedStatus) {
          await tx.message.updateMany({
            where: {
              AND: [messageWhere, { status: MessageStatus.FAILED }],
            },
            data: {
              status: repairedStatus,
              failedReason: null,
            },
          })
        }
      }
      await updateMessageLifecycle(tx, messageWhere, event)
    }

    if (event.type === "email.complained") {
      await tx.client.updateMany({
        where: {
          id: delivery.clientId,
          studioId: delivery.studioId,
          marketingEmailOptIn: true,
        },
        data: {
          marketingEmailOptIn: false,
          marketingConsentSource: "EMAIL_COMPLAINT",
          marketingConsentUpdatedAt: new Date(),
        },
      })
    }

    await recomputeCampaignCounts(tx, delivery.campaignId)
    if (event.click) {
      const clickedMessage = await tx.message.findFirst({ where: messageWhere, select: { id: true } })
      if (clickedMessage) {
        clicked.target = {
          studioId: delivery.studioId,
          messageId: clickedMessage.id,
          clientId: delivery.clientId,
          campaignId: delivery.campaignId,
          automationId: null,
        }
      }
    }
    return { handled: true, campaignId: delivery.campaignId }
  })

  if (result.handled && event.click && clicked.target) {
    await recordEmailLinkClick({
      emailId: event.emailId,
      link: event.click.link,
      clickedAt: event.click.clickedAt,
      target: clicked.target,
    })
  }
  // A junk click must never cut someone off from password resets and booking emails: offers go
  // off, the provider's block comes off, and a dropped account email is sent again once.
  await repairEmailComplaintBlock({
    type: event.type,
    emailId: event.emailId,
    recipients: event.recipients,
    tags: event.tags,
  })
  return result
}
