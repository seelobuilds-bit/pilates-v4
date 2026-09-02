import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { buildProductReport } from "../../src/lib/reporting/products"
import { buildClientEntityStats } from "../../src/lib/reporting/client-entity"
import {
  formatLocalDateTime,
  resolveBookingCancellationRefund,
} from "../../src/lib/booking-cancellation-summary"

const noRefund = resolveBookingCancellationRefund({ payment: { status: "SUCCEEDED", refundedAmount: 0 } })
assert.equal(noRefund.status, "NOT_REFUNDED")
assert.equal(noRefund.label, "Not refunded")

const restoredCredit = resolveBookingCancellationRefund({
  creditLedger: [{ delta: 1, reason: "booking_cancellation_restore", createdAt: new Date("2026-08-01T10:00:00Z") }],
})
assert.equal(restoredCredit.status, "REFUNDED")
assert.deepEqual(restoredCredit.details, ["1 class credit restored"])
assert.equal(formatLocalDateTime(new Date("2026-08-01T16:30:00Z"), "Europe/Dublin"), "01/08/2026, 17:30")

const client = (id: string) => ({ id, firstName: `Client ${id}`, lastName: "Test", email: `${id}@example.com` })
const productReport = buildProductReport({
  now: new Date("2026-08-17T12:00:00Z"),
  grants: [
    {
      id: "pack-1",
      kind: "PACK",
      status: "ACTIVE",
      title: "Ten Class Pack",
      totalCredits: 10,
      remainingCredits: 6,
      startsAt: new Date("2026-08-01T00:00:00Z"),
      expiresAt: null,
      grantedAt: new Date("2026-08-01T09:30:00Z"),
      amountPaid: 150,
      currency: "eur",
      client: client("a"),
      location: { id: "loc", name: "Reformed" },
    },
    {
      id: "pack-2",
      kind: "PACK",
      status: "ACTIVE",
      title: "Ten Class Pack",
      totalCredits: 10,
      remainingCredits: 4,
      startsAt: new Date("2026-08-02T00:00:00Z"),
      expiresAt: null,
      grantedAt: new Date("2026-08-02T09:30:00Z"),
      amountPaid: 150,
      currency: "eur",
      client: client("b"),
      location: { id: "loc", name: "Reformed" },
    },
    {
      id: "membership-1",
      kind: "MEMBERSHIP",
      status: "ACTIVE",
      title: "Unlimited Membership",
      totalCredits: 4,
      remainingCredits: 0,
      startsAt: new Date("2026-08-01T00:00:00Z"),
      expiresAt: new Date("2026-09-01T00:00:00Z"),
      grantedAt: new Date("2026-08-03T09:30:00Z"),
      amountPaid: 120,
      currency: "eur",
      client: client("c"),
      location: null,
    },
  ],
  membershipPlans: [
    {
      id: "plan-1",
      kind: "MEMBERSHIP",
      status: "active",
      title: "Unlimited Membership",
      startDate: new Date("2026-07-01T00:00:00Z"),
      endDate: null,
      client: { id: "c" },
    },
  ],
})
assert.deepEqual(
  productReport.products.map((row) => [row.title, row.holderCount, row.purchaseCount, row.remainingCredits]),
  [
    ["Ten Class Pack", 2, 2, 10],
    ["Unlimited Membership", 1, 1, 0],
  ]
)
assert.equal(productReport.recentPurchases[0].client.id, "c")

const cancellationTimeline = buildClientEntityStats({
  reportBookings: [
    {
      status: "CANCELLED",
      paidAmount: null,
      createdAt: new Date("2026-08-01T09:00:00Z"),
      cancelledAt: new Date("2026-08-16T10:00:00Z"),
      cancellationReason: "studio cancellation",
      classSession: {
        startTime: new Date("2027-01-01T09:00:00Z"),
        classType: { name: "Later class", price: 20 },
        teacher: { user: { firstName: "Test", lastName: "Teacher" } },
        location: { name: "Reformed" },
      },
    },
    {
      status: "CANCELLED",
      paidAmount: null,
      createdAt: new Date("2026-08-01T09:00:00Z"),
      cancelledAt: new Date("2026-08-17T10:00:00Z"),
      cancellationReason: "Client cancellation finalized after the payment provider confirmed the refund",
      classSession: {
        startTime: new Date("2026-08-18T09:00:00Z"),
        classType: { name: "Sooner class", price: 20 },
        teacher: { user: { firstName: "Test", lastName: "Teacher" } },
        location: { name: "Reformed" },
      },
    },
  ],
  endDate: new Date("2026-08-17T23:59:59Z"),
  credits: 0,
  timeZone: "Europe/Dublin",
})
assert.match(cancellationTimeline.activityTimeline[0].details, /^Sooner class/)
assert.match(cancellationTimeline.activityTimeline[0].details, /Cancelled by client/)

const source = (path: string) => readFileSync(path, "utf8")
const ownerClassPage = source("src/app/(dashboard)/studio/schedule/[classId]/page.tsx")
assert.match(ownerClassPage, /Cancelled bookings/)
assert.match(ownerClassPage, /Waiting list/)
assert.match(ownerClassPage, /First class/)
assert.match(ownerClassPage, /Cancel this class only/)
assert.match(ownerClassPage, /Cancel all future/)
assert.match(ownerClassPage, /api\/studio\/schedule\/\$\{resolvedParams\.classId\}`.*, \{ cache: "no-store" \}/)
const ownerClassRoute = source("src/app/api/studio/schedule/[classId]/route.ts")
assert.match(ownerClassRoute, /export const dynamic = "force-dynamic"/)
assert.match(ownerClassRoute, /"Cache-Control": "private, no-store, max-age=0"/)

const waitlistRoute = source("src/app/api/booking/[subdomain]/waitlist/route.ts")
assert.equal(waitlistRoute.includes('kind: "ALREADY_BOOKED"'), false)
assert.match(source("src/app/api/booking/[subdomain]/book/route.ts"), /existingBooking && !waitlistClaimId/)
assert.match(source("src/lib/booking-payment-settlement.ts"), /existingActiveBooking && !validWaitlistClaim/)

const teacherScheduleRoute = source("src/app/api/teacher/schedule/route.ts")
assert.match(teacherScheduleRoute, /studioId: teacher\.studioId/)
assert.match(teacherScheduleRoute, /canManageClass: classSession\.teacherId === teacherId/)
const teacherClassPage = source("src/app/(dashboard)/teacher/schedule/[classId]/page.tsx")
assert.match(teacherClassPage, /View only/)
assert.match(teacherClassPage, /classSession\.canManageClass/)
assert.match(teacherClassPage, /api\/teacher\/schedule\/\$\{resolvedParams\.classId\}`.*, \{ cache: "no-store" \}/)
const teacherClassRoute = source("src/app/api/teacher/schedule/[classId]/route.ts")
assert.match(teacherClassRoute, /export const dynamic = "force-dynamic"/)
assert.match(teacherClassRoute, /"Cache-Control": "private, no-store, max-age=0"/)

const waitlistHelper = source("src/lib/waitlist.ts")
assert.match(waitlistHelper, /export async function promoteNextWaitlistEntry/)
assert.match(waitlistHelper, /const waitingEntries = await dbClient\.waitlist\.findMany/)
assert.match(waitlistHelper, /id: \{ in: waitingEntries\.map/)
assert.match(waitlistHelper, /status: "NOTIFIED"/)

const reportsPage = source("src/app/(dashboard)/studio/reports/page.tsx")
assert.match(reportsPage, /Active packages and memberships/)
assert.match(reportsPage, /Recent purchasers/)

const entityLoaders = source("src/lib/reporting/entity-loaders.ts")
assert.match(entityLoaders, /status: "CANCELLED",\s+cancelledAt: \{\s+gte: args\.startDate,\s+lte: args\.endDate/)
assert.match(entityLoaders, /status: "CANCELLED",\s+cancelledAt: null,\s+updatedAt: \{/)

console.log("Reformed action tracker regression logic passed")
