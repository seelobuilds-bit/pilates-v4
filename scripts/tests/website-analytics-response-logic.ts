import assert from "node:assert/strict"
import {
  buildWebsiteAnalyticsFallbackPayload,
  buildWebsiteAnalyticsPayload,
} from "../../src/lib/website-analytics/payload"

function run() {
  const fallback = buildWebsiteAnalyticsFallbackPayload()
  const payload = buildWebsiteAnalyticsPayload({
    ...fallback,
    overview: { ...fallback.overview, totalPageViews: 120, uniqueVisitors: 30, visits: 40, bookedVisitors: 6 },
    topPages: [{ path: "/", views: 100, visitors: 28 }],
    topSources: [{ source: "Instagram", visits: 20, visitors: 18, booked: 3 }],
    deviceBreakdown: [{ device: "mobile", count: 18 }],
    recentEvents: [{ at: "2026-09-29T10:00:00.000Z", path: "/", source: "Instagram", device: "mobile", country: "IE" }],
    visitorTrend: [{ period: "2026-09-29T00:00", visitors: 5, pageviews: 8 }],
    status: { lastEventAt: "2026-09-29T10:00:00.000Z" },
  })

  assert.equal(payload.overview.totalPageViews, 120)
  assert.equal(payload.topPages[0].path, "/")
  assert.equal(payload.topSources[0].booked, 3)
  assert.equal(payload.visitorTrend[0].pageviews, 8)
  assert.equal(payload.status.lastEventAt, "2026-09-29T10:00:00.000Z")

  assert.deepEqual(buildWebsiteAnalyticsFallbackPayload(), {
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
  })

  console.log("Website analytics response logic passed")
}

run()
