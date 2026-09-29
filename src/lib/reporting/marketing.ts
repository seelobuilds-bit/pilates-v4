import { db } from "../db"
import { isAttendedBookingStatus } from "./attendance"
import { ratioPercentage } from "./metrics"
import { loadCampaignOfferBookings } from "./campaign-offer-bookings-query"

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
  firstSentAtByClientId: Map<string, Date>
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
          ? `${bookingsFromEmail} people booked after getting an email in this period.`
          : "Nobody has booked after getting an email in this period yet.",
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
  offerBookingsByCampaignId,
}: {
  campaignBuckets: Map<string, CampaignBucket>
  campaignNameById: Map<string, string>
  // Only campaigns that carried an offer or discount code; the rest show no bookings figure.
  offerBookingsByCampaignId: Map<string, number>
}) {
  return Array.from(campaignBuckets.entries())
    .map(([campaignId, bucket]) => ({
      id: campaignId,
      name: campaignNameById.get(campaignId) || "Campaign",
      sent: bucket.sent,
      opened: bucket.opened,
      clicked: bucket.clicked,
      bookings: offerBookingsByCampaignId.get(campaignId) ?? null,
    }))
    .sort((a, b) => b.sent - a.sent || a.name.localeCompare(b.name))
    .slice(0, 10)
}

/** Earliest message per client, so "booked after the email" is judged from the first one they got. */
export function firstSentAtByClient(messages: Array<Pick<MessageLike, "clientId" | "createdAt">>) {
  const firstSentAt = new Map<string, Date>()
  for (const message of messages) {
    if (!message.clientId) continue
    const current = firstSentAt.get(message.clientId)
    if (!current || message.createdAt.getTime() < current.getTime()) firstSentAt.set(message.clientId, message.createdAt)
  }
  return firstSentAt
}

/** People who made a booking after the first email they got; a booking made before it is not the email's doing. */
export function countClientsBookedAfterEmail(
  firstSentAtByClientId: Map<string, Date>,
  bookings: Array<{ clientId: string; createdAt: Date }>
) {
  const booked = new Set<string>()
  for (const booking of bookings) {
    const sentAt = firstSentAtByClientId.get(booking.clientId)
    if (sentAt && booking.createdAt.getTime() > sentAt.getTime()) booked.add(booking.clientId)
  }
  return booked.size
}

export async function buildMarketingSummary({
  studioId,
  startDate,
  reportEndDate,
  periodMessages,
  previousPeriodMessages,
  reminderAutomations,
  winbackAutomations,
  bookings,
  previousBookings,
}: {
  studioId: string
  startDate: Date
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

  const firstEmailAtByClientId = firstSentAtByClient(periodEmailMessages)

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
  const firstWinbackAtByClientId = firstSentAtByClient(
    periodMessages.filter((message) => message.automationId && winbackAutomationIds.has(message.automationId))
  )

  // Bookings made (whatever the class date) from the start of the period, by anyone emailed in it.
  const emailedClientIds = Array.from(new Set([...firstEmailAtByClientId.keys(), ...firstWinbackAtByClientId.keys()]))

  const [bookingsAfterEmails, campaignDefinitions] = await Promise.all([
    emailedClientIds.length
      ? db.booking.findMany({
          where: {
            studioId,
            clientId: {
              in: emailedClientIds,
            },
            status: {
              in: ["CONFIRMED", "COMPLETED", "NO_SHOW"],
            },
            createdAt: {
              gte: startDate,
              lt: reportEndDate,
            },
          },
          select: {
            clientId: true,
            createdAt: true,
          },
        })
      : Promise.resolve([]),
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
            body: true,
            htmlBody: true,
            promotionId: true,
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
      firstSentAtByClientId: new Map<string, Date>(),
    }
    existing.sent += 1
    if (message.openedAt || message.status === "OPENED" || message.status === "CLICKED") {
      existing.opened += 1
    }
    if (message.clickedAt || message.status === "CLICKED") {
      existing.clicked += 1
    }
    if (message.clientId) {
      const firstSentAt = existing.firstSentAtByClientId.get(message.clientId)
      if (!firstSentAt || message.createdAt.getTime() < firstSentAt.getTime()) {
        existing.firstSentAtByClientId.set(message.clientId, message.createdAt)
      }
    }
    campaignBuckets.set(message.campaignId, existing)
  }

  const campaignNameById = new Map(campaignDefinitions.map((campaign) => [campaign.id, campaign.name]))
  const offerBookingsByCampaignId = await loadCampaignOfferBookings({
    studioId,
    reportEndDate,
    campaigns: campaignDefinitions,
    firstSentAtByCampaignId: new Map(
      Array.from(campaignBuckets.entries()).map(([campaignId, bucket]) => [campaignId, bucket.firstSentAtByClientId])
    ),
  })
  const campaignRows = buildCampaignRows({
    campaignBuckets,
    campaignNameById,
    offerBookingsByCampaignId,
  })

  const bookingsFromEmail = countClientsBookedAfterEmail(firstEmailAtByClientId, bookingsAfterEmails)
  const winbackSuccess = countClientsBookedAfterEmail(firstWinbackAtByClientId, bookingsAfterEmails)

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
