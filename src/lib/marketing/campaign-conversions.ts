// "X of Y booked from this email".
//
// Bookings carry no attribution columns, so a conversion is inferred from timing:
// a recipient counts as booked when they created at least one booking within
// CAMPAIGN_CONVERSION_WINDOW_DAYS of the moment their own copy of the campaign was sent.

export const CAMPAIGN_CONVERSION_WINDOW_DAYS = 7

// Booking statuses that represent a real booking (pending and cancelled ones do not count).
export const CAMPAIGN_CONVERSION_BOOKING_STATUSES = ["CONFIRMED", "COMPLETED", "NO_SHOW"] as const

// Campaign statuses whose rows show delivery stats in the campaign list.
const CAMPAIGN_CONVERSION_LIST_STATUSES = new Set(["SENT", "SENDING"])

const DAY_MS = 24 * 60 * 60 * 1000
const BOOKING_CLIENT_ID_CHUNK_SIZE = 10000

export type CampaignConversionDelivery = {
  campaignId: string
  clientId: string
  sentAt: Date | null
}

export type CampaignConversionBooking = {
  clientId: string
  createdAt: Date
}

export type CampaignConversionSummary = {
  recipients: number
  booked: number
  windowDays: number
}

export function shouldListCampaignConversion(campaign: { status: string; sentCount: number }) {
  return CAMPAIGN_CONVERSION_LIST_STATUSES.has(campaign.status) && campaign.sentCount > 0
}

function hasBookingInWindow(sortedBookingTimes: number[], windowStart: number, windowEnd: number) {
  // First booking at or after windowStart (inclusive); it converts if it is before windowEnd (exclusive).
  let low = 0
  let high = sortedBookingTimes.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (sortedBookingTimes[middle] < windowStart) low = middle + 1
    else high = middle
  }
  return low < sortedBookingTimes.length && sortedBookingTimes[low] < windowEnd
}

/**
 * Pure: resolves, per campaign, how many distinct sent-to recipients booked inside their own
 * [sentAt, sentAt + windowDays) window. Deliveries that were never sent are ignored, a recipient
 * with several bookings counts once, and the same client in two campaigns is judged per campaign.
 * Campaigns with no sent deliveries are absent from the result.
 */
export function summarizeCampaignConversions(
  deliveries: CampaignConversionDelivery[],
  bookings: CampaignConversionBooking[],
  windowDays: number = CAMPAIGN_CONVERSION_WINDOW_DAYS
): Map<string, CampaignConversionSummary> {
  const windowMs = windowDays * DAY_MS

  const bookingTimesByClient = new Map<string, number[]>()
  for (const booking of bookings) {
    const time = booking.createdAt.getTime()
    if (!Number.isFinite(time)) continue
    const times = bookingTimesByClient.get(booking.clientId)
    if (times) times.push(time)
    else bookingTimesByClient.set(booking.clientId, [time])
  }
  for (const times of bookingTimesByClient.values()) times.sort((a, b) => a - b)

  const recipientsByCampaign = new Map<string, { recipients: Set<string>; booked: Set<string> }>()
  for (const delivery of deliveries) {
    if (!delivery.sentAt) continue
    const sentTime = delivery.sentAt.getTime()
    if (!Number.isFinite(sentTime)) continue

    let entry = recipientsByCampaign.get(delivery.campaignId)
    if (!entry) {
      entry = { recipients: new Set(), booked: new Set() }
      recipientsByCampaign.set(delivery.campaignId, entry)
    }
    entry.recipients.add(delivery.clientId)

    if (entry.booked.has(delivery.clientId)) continue
    const times = bookingTimesByClient.get(delivery.clientId)
    if (times && hasBookingInWindow(times, sentTime, sentTime + windowMs)) {
      entry.booked.add(delivery.clientId)
    }
  }

  const summary = new Map<string, CampaignConversionSummary>()
  for (const [campaignId, entry] of recipientsByCampaign) {
    summary.set(campaignId, {
      recipients: entry.recipients.size,
      booked: entry.booked.size,
      windowDays,
    })
  }
  return summary
}

/**
 * Loads conversions for many campaigns without N+1: one deliveries query for every campaign id,
 * then one bookings query spanning the combined window, resolved in memory.
 */
export async function loadCampaignConversions(
  studioId: string,
  campaignIds: string[]
): Promise<Map<string, CampaignConversionSummary>> {
  const uniqueCampaignIds = [...new Set(campaignIds.filter(Boolean))]
  if (uniqueCampaignIds.length === 0) return new Map()

  // Imported lazily so the pure summary above stays loadable without a database client
  // (the ts-node logic tests import this module directly).
  const { db } = await import("@/lib/db")

  const deliveries = await db.campaignDelivery.findMany({
    where: {
      studioId,
      campaignId: { in: uniqueCampaignIds },
      sentAt: { not: null },
    },
    select: { campaignId: true, clientId: true, sentAt: true },
  })
  if (deliveries.length === 0) return new Map()

  let earliestSent = Number.POSITIVE_INFINITY
  let latestSent = Number.NEGATIVE_INFINITY
  const clientIds = new Set<string>()
  for (const delivery of deliveries) {
    if (!delivery.sentAt) continue
    const sentTime = delivery.sentAt.getTime()
    if (sentTime < earliestSent) earliestSent = sentTime
    if (sentTime > latestSent) latestSent = sentTime
    clientIds.add(delivery.clientId)
  }
  if (clientIds.size === 0) return new Map()

  const windowStart = new Date(earliestSent)
  const windowEnd = new Date(latestSent + CAMPAIGN_CONVERSION_WINDOW_DAYS * DAY_MS)

  // A single query in practice; only split so a very large audience cannot exceed the
  // database's bind-parameter limit.
  const allClientIds = [...clientIds]
  const bookings: CampaignConversionBooking[] = []
  for (let index = 0; index < allClientIds.length; index += BOOKING_CLIENT_ID_CHUNK_SIZE) {
    const chunk = await db.booking.findMany({
      where: {
        studioId,
        clientId: { in: allClientIds.slice(index, index + BOOKING_CLIENT_ID_CHUNK_SIZE) },
        status: { in: [...CAMPAIGN_CONVERSION_BOOKING_STATUSES] },
        createdAt: { gte: windowStart, lt: windowEnd },
      },
      select: { clientId: true, createdAt: true },
    })
    for (const booking of chunk) bookings.push(booking)
  }

  return summarizeCampaignConversions(deliveries, bookings)
}
