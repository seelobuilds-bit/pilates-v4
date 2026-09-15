import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { buildClientEntityStats, mapClientCommunications } from "../../src/lib/reporting/client-entity"

const reportBookings = [
  {
    status: "COMPLETED",
    paidAmount: null,
    payment: null,
    createdAt: new Date("2026-03-01T12:00:00.000Z"),
    classSession: {
      startTime: new Date("2026-03-02T09:00:00.000Z"),
      classType: { name: "Reformer", price: 40 },
      teacher: { user: { firstName: "Ada", lastName: "Bell" } },
      location: { name: "City Studio" },
    },
  },
  {
    status: "CONFIRMED",
    paidAmount: 55,
    payment: { status: "SUCCEEDED" },
    createdAt: new Date("2026-03-03T12:00:00.000Z"),
    classSession: {
      startTime: new Date("2026-03-04T09:00:00.000Z"),
      classType: { name: "Mat", price: 30 },
      teacher: { user: { firstName: "Leo", lastName: "Hart" } },
      location: { name: "Harbor Studio" },
    },
  },
  {
    status: "CANCELLED",
    paidAmount: null,
    payment: {
      status: "REFUNDED",
      refundedAmount: 30,
      refundedAt: new Date("2026-03-05T13:00:00.000Z"),
      currency: "gbp",
    },
    cancelledAt: new Date("2026-03-05T12:30:00.000Z"),
    cancellationReason: "Client cancellation: no refund requested",
    creditLedger: [
      {
        delta: 1,
        reason: "booking_cancellation_restore",
        source: "client_cancellation",
        createdAt: new Date("2026-03-05T12:31:00.000Z"),
        clientCreditGrant: { title: "Ten Class Pack", kind: "PACK" },
      },
    ],
    createdAt: new Date("2026-03-05T12:00:00.000Z"),
    classSession: {
      startTime: new Date("2026-03-06T09:00:00.000Z"),
      classType: { name: "Mat", price: 30 },
      teacher: { user: { firstName: "Leo", lastName: "Hart" } },
      location: { name: "Harbor Studio" },
    },
  },
]

const stats = buildClientEntityStats({
  reportBookings,
  endDate: new Date("2026-03-15T00:00:00.000Z"),
  credits: 3,
})

assert.equal(stats.totalSpent, 55)
assert.equal(stats.totalBookings, 2)
assert.equal(stats.completedClasses, 1)
assert.equal(stats.cancelRate, 33.3)
assert.equal(stats.membershipType, "3 active credits")
assert.equal(stats.classBreakdown.length, 2)
assert.equal(stats.teacherBreakdown.length, 2)
assert.equal(stats.locationBreakdown.length, 2)
assert.equal(stats.monthlyBookings.length, 6)
assert.equal(stats.activityTimeline.length, 3)
assert.match(stats.activityTimeline[0].details, /Cancelled by client/)
assert.match(stats.activityTimeline[0].details, /Credit returned and money refunded \(Cash refunded: GBP 30\.00, 1 class credit restored\)/)
assert.match(stats.activityTimeline[0].details, /Package: Ten Class Pack/)
assert.match(stats.activityTimeline[0].date, /^05\/03\/2026, 12:30$/)
assert.deepEqual(
  stats.activityTimeline.map((entry) => entry.action),
  ["Cancelled", "Booked", "Completed"],
  "activity must be ordered by the actual event timestamp, including cancellation time"
)

const communications = mapClientCommunications([
  {
    id: "m1",
    channel: "CHAT",
    direction: "INBOUND",
    subject: null,
    body: "Hi there",
    createdAt: new Date("2026-03-01T10:00:00.000Z"),
  },
])

assert.deepEqual(communications, [
  {
    id: "m1",
    type: "chat",
    direction: "inbound",
    subject: undefined,
    content: "Hi there",
    timestamp: "2026-03-01T10:00:00.000Z",
  },
])

const entityLoaderSource = readFileSync(
  join(process.cwd(), "src", "lib", "reporting", "entity-loaders.ts"),
  "utf8"
)
assert.match(
  entityLoaderSource,
  /const creditSummary = studio[\s\S]*getClientCreditSummary/,
  "client detail totals must use the same grant-backed summary as checkout"
)
assert.match(
  entityLoaderSource,
  /locationCreditBalances: visibleLocationCreditBalances/,
  "client detail location balances must not expose a stale cached refunded balance"
)
assert.match(
  entityLoaderSource,
  /db\.booking\.count\(\{[\s\S]*clientId: client\.id[\s\S]*studioId: args\.studioId[\s\S]*status: \{ not: "CANCELLED" \}[\s\S]*\}\)/,
  "client detail booking total must count every non-cancelled booking without a date cutoff"
)
assert.match(
  entityLoaderSource,
  /totalBookings: totalNonCancelledBookings/,
  "client detail stats must expose the all-time non-cancelled booking count"
)

console.log("Reporting client entity logic passed")
