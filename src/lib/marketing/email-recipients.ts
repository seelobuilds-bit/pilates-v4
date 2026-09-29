// Loads who got a campaign or automation email and what they did next. The counting rules live
// in email-recipients-logic.ts, which is also what the "Email results" group rule uses.

import { db } from "@/lib/db"
import {
  EMAIL_RECIPIENT_BOOKING_STATUSES,
  clampBookedDays,
  parseEmailVariant,
  summarizeEmailRecipients,
  type EmailRecipientBooking,
  type EmailRecipientRow,
  type EmailRecipientSend,
  type EmailSourceKind,
} from "./email-recipients-logic"

const DAY_MS = 24 * 60 * 60 * 1000
const CLIENT_ID_CHUNK_SIZE = 5000

function fullName(firstName?: string | null, lastName?: string | null) {
  return `${firstName || ""} ${lastName || ""}`.trim()
}

async function loadCampaignSends(studioId: string, campaignId: string, clientIds?: readonly string[]): Promise<EmailRecipientSend[]> {
  const deliveries = await db.campaignDelivery.findMany({
    where: {
      studioId,
      campaignId,
      channel: "EMAIL",
      ...(clientIds ? { clientId: { in: [...clientIds] } } : {}),
    },
    select: {
      clientId: true,
      toAddress: true,
      status: true,
      sentAt: true,
      openedAt: true,
      clickedAt: true,
      bouncedAt: true,
      failedAt: true,
      variant: true,
      client: { select: { firstName: true, lastName: true } },
    },
  })
  return deliveries.map((delivery) => {
    // A copy the provider refused (never sent) still counts as bounced for the person.
    const failed = delivery.status === "FAILED" || delivery.status === "BOUNCED"
    const bouncedAt = delivery.bouncedAt || (failed ? delivery.failedAt || delivery.sentAt : null)
    return {
      clientId: delivery.clientId,
      name: fullName(delivery.client?.firstName, delivery.client?.lastName) || delivery.toAddress,
      email: delivery.toAddress,
      sentAt: delivery.sentAt || (failed ? bouncedAt : null),
      openedAt: delivery.openedAt,
      clickedAt: delivery.clickedAt,
      bouncedAt,
      variant: parseEmailVariant(delivery.variant),
    }
  })
}

async function loadAutomationSends(studioId: string, automationId: string, clientIds?: readonly string[]): Promise<EmailRecipientSend[]> {
  const [messages, variantJobs] = await Promise.all([
    db.message.findMany({
      where: {
        studioId,
        automationId,
        channel: "EMAIL",
        direction: "OUTBOUND",
        clientId: clientIds ? { in: [...clientIds] } : { not: null },
      },
      select: {
        clientId: true,
        toAddress: true,
        toName: true,
        status: true,
        sentAt: true,
        openedAt: true,
        clickedAt: true,
        updatedAt: true,
        replyToId: true,
      },
    }),
    // Automation emails record their job in replyToId; the job holds the A/B version.
    db.automationJob.findMany({
      where: { studioId, automationId, variant: { not: null }, ...(clientIds ? { clientId: { in: [...clientIds] } } : {}) },
      select: { id: true, variant: true },
    }),
  ])
  const variantByJob = new Map(variantJobs.map((job) => [job.id, parseEmailVariant(job.variant)]))
  return messages.flatMap((message) => {
    if (!message.clientId) return []
    const failed = message.status === "FAILED" || message.status === "BOUNCED"
    // A failure before sending leaves sentAt empty; a bounce reported later keeps it.
    if (message.status === "FAILED" && !message.sentAt) return []
    const bouncedAt = failed ? message.updatedAt : null
    return [
      {
        clientId: message.clientId,
        name: message.toName?.trim() || message.toAddress,
        email: message.toAddress,
        sentAt: message.sentAt || bouncedAt,
        openedAt: message.openedAt,
        clickedAt: message.clickedAt,
        bouncedAt,
        variant: message.replyToId ? variantByJob.get(message.replyToId) || null : null,
      },
    ]
  })
}

async function loadBookingsAfter(studioId: string, sends: readonly EmailRecipientSend[], bookedDays: number) {
  const sentTimes = sends.map((send) => send.sentAt?.getTime()).filter((time): time is number => typeof time === "number")
  if (sentTimes.length === 0) return []
  const from = new Date(Math.min(...sentTimes))
  const to = new Date(Math.max(...sentTimes) + bookedDays * DAY_MS)
  const clientIds = [...new Set(sends.map((send) => send.clientId))]
  const bookings: EmailRecipientBooking[] = []
  for (let index = 0; index < clientIds.length; index += CLIENT_ID_CHUNK_SIZE) {
    const rows = await db.booking.findMany({
      where: {
        studioId,
        clientId: { in: clientIds.slice(index, index + CLIENT_ID_CHUNK_SIZE) },
        status: { in: [...EMAIL_RECIPIENT_BOOKING_STATUSES] },
        createdAt: { gte: from, lt: to },
      },
      select: { clientId: true, createdAt: true },
    })
    bookings.push(...rows)
  }
  return bookings
}

/**
 * Everyone the email went to, with opened / clicked / booked / bounced. Pass `clientIds` to check
 * only some people (the group rule does this for a single customer).
 */
export async function loadEmailRecipients(input: {
  studioId: string
  kind: EmailSourceKind
  id: string
  bookedDays?: number
  clientIds?: readonly string[]
}): Promise<EmailRecipientRow[]> {
  if (input.clientIds && input.clientIds.length === 0) return []
  const bookedDays = clampBookedDays(input.bookedDays)
  const sends =
    input.kind === "campaign"
      ? await loadCampaignSends(input.studioId, input.id, input.clientIds)
      : await loadAutomationSends(input.studioId, input.id, input.clientIds)
  const bookings = await loadBookingsAfter(input.studioId, sends, bookedDays)
  return summarizeEmailRecipients(sends, bookings, bookedDays)
}

/** Campaigns and automations a group rule can point at: every email one this studio has. */
export async function loadEmailSourceOptions(studioId: string) {
  const [campaigns, automations] = await Promise.all([
    db.campaign.findMany({
      where: { studioId, channel: "EMAIL", status: { in: ["SENDING", "SENT", "SCHEDULED"] } },
      select: { id: true, name: true, sentAt: true, scheduledAt: true, totalRecipients: true },
      orderBy: [{ sentAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }],
      take: 200,
    }),
    db.automation.findMany({
      where: { studioId, status: { not: "ARCHIVED" } },
      select: { id: true, name: true, status: true, totalSent: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
  ])
  return {
    campaigns: campaigns.map((campaign) => ({
      id: campaign.id,
      name: campaign.name,
      sentAt: (campaign.sentAt || campaign.scheduledAt)?.toISOString() || null,
      recipients: campaign.totalRecipients,
    })),
    automations: automations.map((automation) => ({
      id: automation.id,
      name: automation.name,
      status: automation.status,
      sent: automation.totalSent,
    })),
  }
}
