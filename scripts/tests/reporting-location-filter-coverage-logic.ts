import assert from "node:assert/strict"
import fs from "node:fs"
import { buildStudioReportRequestArgs } from "../../src/lib/reporting/studio-report-request-args"
import { buildStudioReportPayload } from "../../src/lib/reporting/studio-report-payload"

const requestArgs = buildStudioReportRequestArgs(
  "studio-location-filter",
  new URLSearchParams({
    currency: "EUR",
    locationId: "loc-central",
  })
)

assert.equal(requestArgs.locationId, "loc-central")
assert.equal(requestArgs.currency, "eur")

const allLocationArgs = buildStudioReportRequestArgs(
  "studio-location-filter",
  new URLSearchParams({
    currency: "all",
    locationId: "all",
  })
)

assert.equal(allLocationArgs.locationId, undefined)
assert.equal(allLocationArgs.currency, undefined)

const payload = buildStudioReportPayload({
  days: 30,
  startDate: new Date("2026-03-01T00:00:00.000Z"),
  reportEndDate: new Date("2026-03-31T00:00:00.000Z"),
  locationId: "loc-central",
  locations: [
    { id: "loc-central", name: "Central" },
    { id: "loc-east", name: "East" },
  ],
  revenue: { total: 100 },
  clients: { total: 10 },
  instructors: [],
  retention: {},
  classes: {},
  bookings: {},
  marketing: {},
  social: {},
})

assert.equal(payload.selectedLocationId, "loc-central")
assert.deepEqual(payload.locations, [
  { id: "loc-central", name: "Central" },
  { id: "loc-east", name: "East" },
])

const reportsPageSource = fs.readFileSync("src/app/(dashboard)/studio/reports/page.tsx", "utf8")
assert.match(
  reportsPageSource,
  /if \(locationId && locationId !== "all"\) {\s*params\.set\("locationId", locationId\)\s*}/,
  "owner reports query should include selected location ids"
)
assert.match(
  reportsPageSource,
  /<Select value={locationId} onValueChange={setLocationId}/,
  "owner reports page should expose a location selector"
)
assert.match(
  reportsPageSource,
  /reportQuery={buildReportsQuery\(period, locationId, moneyCurrency\)}/,
  "metric drilldowns should inherit the selected report location"
)
assert.match(
  reportsPageSource,
  /<FillRateByDayCard[\s\S]*byDayPrevious={reportData\.utilisation\.byDayPrevious}[\s\S]*overTime={reportData\.utilisation\.byDayOverTime}/,
  "reports page should draw class fill rate by day with the earlier period and the week-by-week view"
)
const fillRateCardSource = fs.readFileSync("src/components/reporting/fill-rate-by-day-card.tsx", "utf8")
assert.match(
  fillRateCardSource,
  /export function normalizeFillRateDays/,
  "fill-rate-by-day rows should be normalized into a stable Monday-to-Sunday graphic"
)
assert.match(
  fillRateCardSource,
  /grid grid-cols-7 items-end/,
  "class fill rate by day should render a seven-day bar chart graphic"
)
assert.match(
  fillRateCardSource,
  /No class fill data yet/,
  "class fill rate by day should show a clear empty state instead of a blank chart"
)

const baseQuerySource = fs.readFileSync("src/lib/reporting/studio-report-base-query.ts", "utf8")
const classLocationFilters = baseQuerySource.match(/\.\.\.classSessionLocationFilter/g) || []
assert.ok(
  classLocationFilters.length >= 4,
  `expected locationId filters across report class, booking, and cancellation queries; saw ${classLocationFilters.length}`
)
assert.match(
  baseQuerySource,
  /fetchClassFillRows\({\s*studioId,\s*startDate: previousStartDate,\s*endDate: startDate,\s*locationFilter: classSessionLocationFilter,/,
  "the earlier period's class fill should use the same location and currency filter as this period"
)
assert.match(
  baseQuerySource,
  /function resolveClassSessionLocationFilter\(args: { locationId\?: string; currencyLocationIds\?: string\[\] }\)/,
  "report class/session queries should resolve combined location and currency location filters"
)
assert.match(
  baseQuerySource,
  /const locationClientFilter = locationId[\s\S]*bookings:[\s\S]*some:[\s\S]*classSession:[\s\S]*locationId/,
  "client report rows should be limited to clients with bookings at the selected location"
)
assert.match(
  baseQuerySource,
  /db\.studioStripeAccount\.findMany\({[\s\S]*locationId,[\s\S]*stripeAccountId: true/,
  "store revenue location filters should resolve connected Stripe accounts assigned to the selected location"
)
assert.match(
  baseQuerySource,
  /if \(locationId && connectedAccountIds\.length === 0\) return \[\]/,
  "store revenue location filters should return no store orders when a location has no assigned connected accounts"
)
assert.match(
  baseQuerySource,
  /stripeConnectedAccountId: { in: connectedAccountIds }/,
  "store revenue location filters should limit paid orders to connected accounts assigned to the selected location"
)

console.log("Reporting location filter coverage logic passed")
