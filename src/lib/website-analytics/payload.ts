import type { summarizeWebsiteOverview } from "./metrics"

export type WebsiteAnalyticsRangePayload = {
  period: string
  startDate: string
  endDate: string
}

export type WebsiteAnalyticsOverview = ReturnType<typeof summarizeWebsiteOverview>

export type WebsiteBookedVisitor = {
  clientId: string
  name: string
  source: string
  firstVisitAt: string
  bookedAt: string | null
  firstClass: string | null
  bookings: number
  isNewClient: boolean
}

export type WebsiteRecentVisit = {
  at: string
  path: string
  source: string
  device: string | null
  country: string | null
}

export type WebsiteAnalyticsPayload = {
  overview: WebsiteAnalyticsOverview
  topPages: Array<{ path: string; views: number; visitors: number }>
  topSources: Array<{ source: string; visits: number; visitors: number; booked: number }>
  deviceBreakdown: Array<{ device: string; count: number }>
  countries: Array<{ country: string | null; visitors: number }>
  recentEvents: WebsiteRecentVisit[]
  bookedVisitors: WebsiteBookedVisitor[]
  visitorTrend: Array<{ period: string; visitors: number; pageviews: number }>
  status: { lastEventAt: string | null }
}

export function toWebsiteAnalyticsRangePayload(range: {
  period: string
  startDate: Date
  endDate: Date
}): WebsiteAnalyticsRangePayload {
  return {
    period: range.period,
    startDate: range.startDate.toISOString(),
    endDate: range.endDate.toISOString(),
  }
}

export function buildWebsiteAnalyticsPayload(analytics: WebsiteAnalyticsPayload): WebsiteAnalyticsPayload {
  return {
    overview: analytics.overview,
    topPages: analytics.topPages,
    topSources: analytics.topSources,
    deviceBreakdown: analytics.deviceBreakdown,
    countries: analytics.countries,
    recentEvents: analytics.recentEvents,
    bookedVisitors: analytics.bookedVisitors,
    visitorTrend: analytics.visitorTrend,
    status: analytics.status,
  }
}

export function buildWebsiteAnalyticsFallbackPayload(): WebsiteAnalyticsPayload {
  return {
    overview: {
      totalPageViews: 0,
      uniqueVisitors: 0,
      visits: 0,
      newVisitors: 0,
      returningVisitors: 0,
      avgPagesPerVisit: "0",
      bounceRate: "0",
      bookingClickVisits: 0,
      knownClients: 0,
      bookedVisitors: 0,
      bookings: 0,
      newClients: 0,
      goalVisitors: 0,
      totalConversions: 0,
      conversionRate: "0",
    },
    topPages: [],
    topSources: [],
    deviceBreakdown: [],
    countries: [],
    recentEvents: [],
    bookedVisitors: [],
    visitorTrend: [],
    status: { lastEventAt: null },
  }
}
