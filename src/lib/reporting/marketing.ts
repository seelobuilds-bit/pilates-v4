import { db } from "../db"
import { isAttendedBookingStatus } from "./attendance"
import { ratioPercentage } from "./metrics"
import { emailKeyOf, loadBookingsFromEmails, type BookedFromEmail, type EmailCopy } from "../marketing/email-attribution"

type MessageLike = {
  channel: string | null
  status: string | null
  clientId: string | null
  campaignId: string | null
  automationId: string | null
  openedAt: Date | null
  clickedAt: Date | null
  createdAt: Date
}

type AutomationLike = {
  id: string
}

type BookingLike = {
  status: string
}

type CampaignBucket = {
  sent: number
  opened: number
  clicked: number
}

type MarketingInsightType = "info" | "positive" | "warning"

export function buildMarketingInsights({
  emailsSent,
  emailOpenRate,
  previousEmailOpenRate,
  bookingsFromEmail,
  noShowRate,
  previousNoShowRate,
}: {
  emailsSent: number
  emailOpenRate: number
  previousEmailOpenRate: number
  bookingsFromEmail: number
  noShowRate: number
  previousNoShowRate: number
}) {
  if (emailsSent <= 0) {
    return [
      { type: "info" as const, message: "No outbound email activity yet in this period." },
      { type: "info" as const, message: "Launch a campaign or automation to start collecting marketing performance data." },
    ]
  }

  return [
    {
      type: (emailOpenRate >= previousEmailOpenRate ? "positive" : "warning") as MarketingInsightType,
      message: `Email open rate is ${emailOpenRate}% (${emailOpenRate - previousEmailOpenRate >= 0 ? "+" : ""}${(
        emailOpenRate - previousEmailOpenRate
      ).toFixed(1)}pp vs previous period).`,
    },
    {
      type: (bookingsFromEmail > 0 ? "positive" : "info") as MarketingInsightType,
      message:
        bookingsFromEmail > 0
          ? `${bookingsFromEmail} people booked from an email in this period.`
          : "Nobody has booked from an email in this period yet.",
    },
    {
      type: (noShowRate <= previousNoShowRate ? "positive" : "warning") as MarketingInsightType,
      message: `No-show rate is ${noShowRate}% (${noShowRate <= previousNoShowRate ? "improved" : "up"} from ${previousNoShowRate}%).`,
    },
  ]
}

export function buildCampaignRows({
  campaignBuckets,
  campaignNameById,
  bookedFromEmails,
}: {
  campaignBuckets: Map<string, CampaignBucket>
  campaignNameById: Map<string, string>
  // Keyed "campaign:<id>": the bookings made from each email (email-attribution.ts).
  bookedFromEmails: Map<string, BookedFromEmail>
}) {
  return Array.from(campaignBuckets.entries())
    .map(([campaignId, bucket]) => ({
      id: campaignId,
      name: campaignNameById.get(campaignId) || "Campaign",
      sent: bucket.sent,
      opened: bucket.opened,
      clicked: bucket.clicked,
      bookings: bookedFromEmails.get(`campaign:${campaignId}`)?.bookingIds.size ?? 0,
    }))
    .sort((a, b) => b.sent - a.sent || a.name.localeCompare(b.name))
    .slice(0, 10)
}

/** People who booked from any of these emails. */
export function peopleBookedFrom(bookedFromEmails: Map<string, BookedFromEmail>, emailKeys: Iterable<string>) {
  const people = new Set<string>()
  for (const emailKey of emailKeys) {
    for (const clientId of bookedFromEmails.get(emailKey)?.clientIds || []) people.add(clientId)
  }
  return people.size
}

export async function buildMarketingSummary({
  studioId,
  reportEndDate,
  periodMessages,
  previousPeriodMessages,
  reminderAutomations,
  winbackAutomations,
  bookings,
  previousBookings,
}: {
  studioId: string
  reportEndDate: Date
  periodMessages: MessageLike[]
  previousPeriodMessages: MessageLike[]
  reminderAutomations: AutomationLike[]
  winbackAutomations: AutomationLike[]
  bookings: BookingLike[]
  previousBookings: BookingLike[]
}) {
  const periodEmailMessages = periodMessages.filter((message) => message.channel === "EMAIL")
  const previousPeriodEmailMessages = previousPeriodMessages.filter((message) => message.channel === "EMAIL")
  const emailsSent = periodEmailMessages.length
  const openedEmails = periodEmailMessages.filter(
    (message) => message.openedAt || message.status === "OPENED" || message.status === "CLICKED"
  ).length
  const clickedEmails = periodEmailMessages.filter(
    (message) => message.clickedAt || message.status === "CLICKED"
  ).length
  const previousEmailsSent = previousPeriodEmailMessages.length
  const previousOpenedEmails = previousPeriodEmailMessages.filter(
    (message) => message.openedAt || message.status === "OPENED" || message.status === "CLICKED"
  ).length
  const previousClickedEmails = previousPeriodEmailMessages.filter(
    (message) => message.clickedAt || message.status === "CLICKED"
  ).length

  const emailOpenRate = ratioPercentage(openedEmails, emailsSent, 1)
  const emailClickRate = ratioPercentage(clickedEmails, emailsSent, 1)
  const previousEmailOpenRate = ratioPercentage(previousOpenedEmails, previousEmailsSent, 1)
  const previousEmailClickRate = ratioPercentage(previousClickedEmails, previousEmailsSent, 1)

  const campaignIds = Array.from(
    new Set(
      periodEmailMessages
        .map((message) => message.campaignId)
        .filter((campaignId): campaignId is string => Boolean(campaignId))
    )
  )

  const reminderAutomationIds = new Set(reminderAutomations.map((automation) => automation.id))
  const remindersSent = periodMessages.filter(
    (message) => message.automationId && reminderAutomationIds.has(message.automationId)
  ).length

  const winbackAutomationIds = new Set(winbackAutomations.map((automation) => automation.id))

  // Every campaign or automation message sent in the period, by any channel: bookings made from them
  // up to the end of the period (email-attribution.ts has the rule).
  const copies: EmailCopy[] = []
  for (const message of periodMessages) {
    const emailKey = emailKeyOf(message)
    if (emailKey && message.clientId) copies.push({ emailKey, clientId: message.clientId, sentAt: message.createdAt })
  }

  const [bookedFromEmails, campaignDefinitions] = await Promise.all([
    loadBookingsFromEmails({ studioId, copies, until: reportEndDate }),
    campaignIds.length
      ? db.campaign.findMany({
          where: {
            studioId,
            id: {
              in: campaignIds,
            },
          },
          select: {
            id: true,
            name: true,
          },
        })
      : Promise.resolve([]),
  ])

  const campaignBuckets = new Map<string, CampaignBucket>()
  for (const message of periodEmailMessages) {
    if (!message.campaignId) continue
    const existing = campaignBuckets.get(message.campaignId) || {
      sent: 0,
      opened: 0,
      clicked: 0,
    }
    existing.sent += 1
    if (message.openedAt || message.status === "OPENED" || message.status === "CLICKED") {
      existing.opened += 1
    }
    if (message.clickedAt || message.status === "CLICKED") {
      existing.clicked += 1
    }
    campaignBuckets.set(message.campaignId, existing)
  }

  const campaignNameById = new Map(campaignDefinitions.map((campaign) => [campaign.id, campaign.name]))
  const campaignRows = buildCampaignRows({
    campaignBuckets,
    campaignNameById,
    bookedFromEmails,
  })

  const emailKeys = new Set(periodEmailMessages.map(emailKeyOf).filter((key): key is string => Boolean(key)))
  const bookingsFromEmail = peopleBookedFrom(bookedFromEmails, emailKeys)
  const winbackSuccess = peopleBookedFrom(
    bookedFromEmails,
    Array.from(winbackAutomationIds, (automationId) => `automation:${automationId}`)
  )

  const attendedBookingsThisPeriod = bookings.filter((booking) => isAttendedBookingStatus(booking.status))
  const attendedBookingsPreviousPeriod = previousBookings.filter((booking) => isAttendedBookingStatus(booking.status))
  const noShowRate = ratioPercentage(
    attendedBookingsThisPeriod.filter((booking) => booking.status === "NO_SHOW").length,
    attendedBookingsThisPeriod.length,
    1
  )
  const previousNoShowRate = ratioPercentage(
    attendedBookingsPreviousPeriod.filter((booking) => booking.status === "NO_SHOW").length,
    attendedBookingsPreviousPeriod.length,
    1
  )

  return {
    emailsSent,
    emailOpenRate,
    emailClickRate,
    previousEmailOpenRate,
    previousEmailClickRate,
    bookingsFromEmail,
    remindersSent,
    noShowRate,
    previousNoShowRate,
    winbackSuccess,
    campaigns: campaignRows,
    insights: buildMarketingInsights({
      emailsSent,
      emailOpenRate,
      previousEmailOpenRate,
      bookingsFromEmail,
      noShowRate,
      previousNoShowRate,
    }),
  }
}
