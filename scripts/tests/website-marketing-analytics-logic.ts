import assert from "node:assert/strict"
import {
  summarizeAutomationDeliveryMetrics,
  summarizeDeliveryMetrics,
} from "../../src/lib/marketing/analytics"
import { summarizeWebsiteOverview } from "../../src/lib/website-analytics/metrics"
import {
  extractGroupCount,
  normalizeVisitorTrend,
  resolveWebsiteAnalyticsRange,
} from "../../src/lib/website-analytics/reporting"

function run() {
  const website = summarizeWebsiteOverview({
    pageViews: 125,
    visitors: 25,
    visits: 40,
    singlePageVisits: 10,
    newVisitors: 30,
    bookingClickVisits: 6,
    knownClients: 5,
    bookedVisitors: 4,
    bookings: 7,
    newClients: 2,
    goalVisitors: 0,
  })
  assert.equal(website.conversionRate, "16")
  assert.equal(website.totalConversions, 4)
  assert.equal(website.avgPagesPerVisit, "3.1")
  assert.equal(website.bounceRate, "25")
  // New visitors can never outnumber visitors.
  assert.equal(website.newVisitors, 25)
  assert.equal(website.returningVisitors, 0)

  const websiteZero = summarizeWebsiteOverview({
    pageViews: 0,
    visitors: 0,
    visits: 0,
    singlePageVisits: 0,
    newVisitors: 0,
    bookingClickVisits: 0,
    knownClients: 0,
    bookedVisitors: 0,
    bookings: 0,
    newClients: 0,
    goalVisitors: 0,
  })
  assert.equal(websiteZero.conversionRate, "0")
  assert.equal(websiteZero.avgPagesPerVisit, "0")
  assert.equal(websiteZero.bounceRate, "0")

  const referenceDate = new Date("2026-03-04T12:00:00.000Z")
  const websiteRange = resolveWebsiteAnalyticsRange("30d", referenceDate)
  assert.equal(websiteRange.period, "30d")
  assert.equal(websiteRange.endDate.toISOString(), "2026-03-04T12:00:00.000Z")
  assert.equal(websiteRange.startDate.toISOString(), "2026-02-02T12:00:00.000Z")

  const fallbackRange = resolveWebsiteAnalyticsRange("invalid", referenceDate)
  assert.equal(fallbackRange.period, "7d")
  assert.equal(fallbackRange.startDate.toISOString(), "2026-02-25T12:00:00.000Z")

  assert.equal(extractGroupCount({ id: 12 }), 12)
  assert.equal(extractGroupCount({ _all: 3 }), 3)
  assert.equal(extractGroupCount({}), 0)

  const trend = normalizeVisitorTrend([
    { period: new Date("2026-03-01T00:00:00.000Z"), visitors: "5", pageviews: BigInt(9) },
  ])
  assert.deepEqual(trend, [
    { period: "2026-03-01T00:00:00.000Z", visitors: 5, pageviews: 9 },
  ])

  const delivery = summarizeDeliveryMetrics(100, 80, 30, 12, 5)
  assert.deepEqual(delivery, {
    deliveryRate: 80,
    openRate: 37.5,
    clickRate: 15,
    failureRate: 5,
  })

  const automation = summarizeAutomationDeliveryMetrics(90, 72, 18, 9, 6, 120)
  assert.deepEqual(automation, {
    deliveryRate: 80,
    openRate: 25,
    clickRate: 12.5,
    failureRate: 5,
  })

  console.log("Website and marketing analytics logic passed")
}

run()
