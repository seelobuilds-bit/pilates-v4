// Loads who got a campaign or automation email and what they did next. The counting rules live
// in email-recipients-logic.ts, which is also what the "Email results" group rule uses.

import { db } from "@/lib/db"
import { loadBookingsFromEmails, type EmailCopy } from "./email-attribution"
import {
  parseEmailVariant,
  summarizeEmailRecipients,
  type EmailRecipientRow,
  type EmailRecipientSend,
  type EmailSourceKind,
} from "./email-recipients-logic"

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

/**
 * When each person first booked from this email, by the shared "booked from this email" rule: they
 * used its offer or code, or clicked a link in it and booked within 7 days of the click.
 */
async function loadBookedAtByClient(studioId: string, emailKey: string, sends: readonly EmailRecipientSend[]) {
  const copies: EmailCopy[] = sends.flatMap((send) => (send.sentAt ? [{ emailKey, clientId: send.clientId, sentAt: send.sentAt }] : []))
  if (copies.length === 0) return new Map<string, Date>()
  const booked = (await loadBookingsFromEmails({ studioId, copies, until: new Date() })).get(emailKey)
  if (!booked || booked.bookingIds.size === 0) return new Map<string, Date>()
  const bookings = await db.booking.findMany({
    where: { studioId, id: { in: Array.from(booked.bookingIds) } },
    select: { clientId: true, createdAt: true },
  })
  const bookedAt = new Map<string, Date>()
  for (const booking of bookings) {
    const current = bookedAt.get(booking.clientId)
    if (!current || booking.createdAt < current) bookedAt.set(booking.clientId, booking.createdAt)
  }
  return bookedAt
}

/**
 * Everyone the email went to, with opened / clicked / booked / bounced. Pass `clientIds` to check
 * only some people (the group rule does this for a single customer).
 */
export async function loadEmailRecipients(input: {
  studioId: string
  kind: EmailSourceKind
  id: string
  clientIds?: readonly string[]
}): Promise<EmailRecipientRow[]> {
  if (input.clientIds && input.clientIds.length === 0) return []
  const sends =
    input.kind === "campaign"
      ? await loadCampaignSends(input.studioId, input.id, input.clientIds)
      : await loadAutomationSends(input.studioId, input.id, input.clientIds)
  const bookedAt = await loadBookedAtByClient(input.studioId, `${input.kind}:${input.id}`, sends)
  return summarizeEmailRecipients(sends, bookedAt)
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
