import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { bookingMoveBlocker, moveTargetProblem } from "../../src/lib/staff-booking-move-rules"
import { STUDIO_FEATURES } from "../../src/lib/studio-features/registry"

// Instructors cancel and move clients. The database run is instructor-cancel-move-postgres-e2e.ts;
// this one needs no database and runs in CI.

const repoRoot = process.cwd()
const readSource = (path: string) => readFileSync(join(repoRoot, path), "utf8")
const now = new Date("2026-11-04T10:00:00Z")
const later = new Date("2026-11-05T10:00:00Z")
const creditBooking = {
  status: "CONFIRMED" as const,
  paymentId: null,
  paidAmount: 17,
  bookingGroupId: null,
  groupSize: 1,
  hasPaymentRecord: false,
  creditLedger: [{ delta: -1, reason: "staff booking" }],
  classStartsAt: later,
  now,
}

// Only credit-paid, upcoming, single places move.
assert.equal(bookingMoveBlocker(creditBooking), null)
assert.match(bookingMoveBlocker({ ...creditBooking, status: "COMPLETED" }) || "", /not been checked in/)
assert.match(bookingMoveBlocker({ ...creditBooking, classStartsAt: now }) || "", /already started/)
assert.match(bookingMoveBlocker({ ...creditBooking, bookingGroupId: "bg_1", groupSize: 2 }) || "", /several places/)
assert.equal(bookingMoveBlocker({ ...creditBooking, bookingGroupId: "bg_1", groupSize: 1 }), null, "the last place of a group is a single place")
assert.match(
  bookingMoveBlocker({ ...creditBooking, paymentId: "pay_1", hasPaymentRecord: true, creditLedger: [] }) || "",
  /paid for by card/,
  "a card-paid place is left for the studio, so the payment stays with it"
)
assert.match(bookingMoveBlocker({ ...creditBooking, paidAmount: 0, creditLedger: [] }) || "", /wasn't paid with a credit/)
assert.match(
  bookingMoveBlocker({ ...creditBooking, creditLedger: [{ delta: 0, reason: "membership_future_booking" }] }) || "",
  /next membership payment/
)

// Where they can go.
const target = {
  startTime: later,
  capacity: 5,
  bookedCount: 4,
  clientAlreadyBooked: false,
  bookingFlowConfig: null,
  differentLocation: false,
  locationScopedCredits: false,
  now,
}
assert.equal(moveTargetProblem(target), null)
assert.match(moveTargetProblem({ ...target, bookedCount: 5 }) || "", /full/)
assert.match(moveTargetProblem({ ...target, clientAlreadyBooked: true }) || "", /already booked/)
assert.match(moveTargetProblem({ ...target, startTime: now }) || "", /already started/)
assert.equal(moveTargetProblem({ ...target, differentLocation: true }), null, "shared credits can move anywhere")
assert.match(moveTargetProblem({ ...target, differentLocation: true, locationScopedCredits: true }) || "", /same location/)

// The switch: one setting, on by default, in Timetable.
const feature = STUDIO_FEATURES.find((entry) => entry.key === "timetable.instructorBookingChanges")
assert.ok(feature, "Features & rules has the switch")
assert.equal(feature.type, "boolean")
assert.equal(feature.default, true)

// No new credit rules: the move reuses the studio's own staff cancel and credit booking.
const move = readSource("src/lib/staff-booking-move.ts")
assert.match(move, /cancel: cancelStaffClassBooking, add: addStaffClassBooking/)
assert.match(move, /mode: "existing_credit"/)
assert.match(move, /if \(!cancelled\.restoredCredit\)/, "never spends a credit unless one came back")
assert.doesNotMatch(move, /decrementClientCredit|grantClientCredits|reverseClientCreditDebitForBooking|clientCreditLedger\.create/)

// Every instructor door checks the switch; owners are not affected.
assert.match(readSource("src/app/api/teacher/schedule/[classId]/bookings/[bookingId]/route.ts"), /instructorBookingChangesAllowed/)
const webMove = readSource("src/app/api/teacher/schedule/[classId]/bookings/[bookingId]/move/route.ts")
assert.equal((webMove.match(/instructorBookingChangesAllowed\(/g) || []).length, 2, "list and move both check the switch")
assert.match(webMove, /allowedTeacherId: scope\.teacherId/)
const mobileScope = readSource("src/lib/mobile-staff-booking-scope.ts")
assert.match(mobileScope, /decoded\.role === "TEACHER"[\s\S]*instructorBookingChangesAllowed/)
assert.match(readSource("src/app/api/mobile/schedule/[sessionId]/bookings/[bookingId]/route.ts"), /resolveMobileBookingChangeScope/)
assert.match(readSource("src/app/api/mobile/schedule/[sessionId]/bookings/[bookingId]/move/route.ts"), /resolveMobileBookingChangeScope/)

// The screens show the buttons only when allowed.
assert.match(readSource("src/app/(dashboard)/teacher/schedule/[classId]/page.tsx"), /classSession\.canChangeBookings/)
assert.match(readSource("mobile/app/(app)/schedule/[sessionId].tsx"), /data\.canChangeBookings && token/)
assert.match(
  readSource("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift"),
  /canChangeBooking: response\.canChangeBookings == true/
)

console.log("instructor cancel and move logic: ok")
