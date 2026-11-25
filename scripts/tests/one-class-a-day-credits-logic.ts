import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  classDayOf,
  oneClassADayMessage,
  oneClassADayStaffMessage,
  OneClassADayError,
  OneClassADayTracker,
  ONE_CLASS_A_DAY_CODE,
} from "../../src/lib/one-class-a-day-credits"
import { BOOKING_CREDIT_DEBIT_REVERSAL_REASON } from "../../src/lib/location-scoped-credits"

// One class a day (Tommy, 25 Nov 2026): credits from an "unlimited for N days" special offer
// (Reformed's "Refer a friend") pay for one place per class day. The database end to end test is
// scripts/tests/one-class-a-day-credits-postgres-e2e.ts; this one needs no database.

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8")

// The class day is the calendar day where the class runs, in its own time zone.
{
  const row = (startTime: string, classTimeZone: string | null = null) => ({
    startTime: new Date(startTime),
    classTimeZone,
    locationTimeZone: "Europe/Dublin",
    studioTimeZone: "Europe/Dublin",
    country: "IE",
  })
  assert.deepEqual(classDayOf(row("2026-11-29T11:30:00.000Z")), { dayKey: "2026-11-29", dayLabel: "Sunday 29 November" })
  // 23:30 UTC in July is 00:30 the next morning in Dublin.
  assert.equal(classDayOf(row("2026-07-04T23:30:00.000Z")).dayKey, "2026-07-05")
  // A class's own time zone wins over the location's.
  assert.equal(classDayOf(row("2026-11-29T23:30:00.000Z", "Australia/Sydney")).dayKey, "2026-11-30")
}

// What people read.
{
  const block = { title: "Refer a friend", dayLabel: "Sunday 29 November" }
  assert.equal(
    oneClassADayMessage(block),
    "Your Refer a friend pass covers one class a day, so it can't pay for another place on Sunday 29 November. You can still pay for this place by card."
  )
  assert.equal(
    oneClassADayStaffMessage(block),
    "This client's Refer a friend pass covers one class a day, so it can't pay for another place on Sunday 29 November. Book that place without charge or by card instead."
  )
  assert.match(oneClassADayMessage({ title: "Unlimited pass", dayLabel: "Monday 30 November" }), /^Your Unlimited pass covers/, "no 'pass pass'")
  const error = new OneClassADayError({ grantId: "g", title: "Refer a friend", dayKey: "2026-11-29", dayLabel: "Sunday 29 November" })
  assert.equal(error.code, ONE_CLASS_A_DAY_CODE)
  assert.equal(error.message, oneClassADayMessage(block))
}

// The planner: limited grants pay for one place per day; other grants and unknown days are free.
{
  const sunday = { dayKey: "2026-11-29", dayLabel: "Sunday 29 November" }
  const monday = { dayKey: "2026-11-30", dayLabel: "Monday 30 November" }
  const tracker = new OneClassADayTracker(
    new Map([["pass", "Refer a friend"]]),
    new Map([["pass", new Map([[sunday.dayKey, sunday]])]])
  )
  assert.equal(tracker.limits("pass"), true)
  assert.equal(tracker.limits("pack"), false)
  assert.equal(tracker.allows("pass", sunday), false, "Sunday is already booked on the pass")
  assert.equal(tracker.allows("pack", sunday), true, "an ordinary pack is never limited")
  assert.equal(tracker.allows("pass", null), true, "a spend with no class (a manual change) is not limited")
  assert.equal(tracker.allows("pass", monday), true)
  tracker.take("pass", monday)
  assert.equal(tracker.allows("pass", monday), false, "a second place on Monday in the same booking is not")
  assert.deepEqual(tracker.block("pass", monday), { grantId: "pass", title: "Refer a friend", ...monday })
}

// The days a pass pays for count its spends and their give-backs only: a pass bought together
// with its first class writes its purchase (+14) against that same booking.
{
  const rule = read("src/lib/one-class-a-day-credits.ts")
  assert.match(rule, /AND \(l\.delta < 0 OR l\.reason = \$\{CREDIT_DEBIT_REVERSAL_REASON\}\)/)
  const reversal = rule.match(/const CREDIT_DEBIT_REVERSAL_REASON = "([^"]+)"/)?.[1]
  assert.equal(reversal, BOOKING_CREDIT_DEBIT_REVERSAL_REASON, "the same give-back reason the credit code writes")
}

// Where the rule is asked for: every path that books before payment...
{
  const webBook = read("src/app/api/booking/[subdomain]/book/route.ts")
  assert.match(webBook, /decrementClientCredits\(tx, \{[\s\S]*?enforceOneClassADay: true,\s*\}\)/)
  assert.match(
    webBook,
    /if \(!creditDebit\.ok\) \{[\s\S]*?if \(creditDebit\.oneClassADay\) throw new BookingRuleError\(oneClassADayMessage\(creditDebit\.oneClassADay\)\)\s*if \(chosenCreditGrantId\)/,
    "the pass reason comes before the credit-choice message"
  )
  assert.match(read("src/app/api/mobile/schedule/book/route.ts"), /enforceOneClassADay: true/)
  const staff = read("src/lib/staff-class-booking.ts")
  assert.match(staff, /enforceOneClassADay: !input\.skipOneClassADay/)
  assert.match(staff, /kind: "ONE_CLASS_A_DAY" as const, message: error\.message/)
  const move = read("src/lib/staff-booking-move.ts")
  assert.match(move, /putBack \? \{ skipOneClassADay: true \}/, "only putting a refused move back skips the rule")
  assert.match(move, /bookCredit\(booking\.classSession\.id, true\)/)
  assert.match(move, /bookCredit\(target\.id\)/)

  // ...and the card checkout checks the credits it would use before any payment starts.
  const checkout = read("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
  const checks = checkout.match(
    /const bookingSettlementPlanHash = hashBookingSettlementPlan\(bookingSettlementPlan\)\s*await refuseOneClassADayConflict\(bookingSettlementPlan\.seats\)/g
  )
  assert.equal(checks?.length, 2, "both checkout plans (memberships and single/pack) are checked")
  assert.ok(
    checkout.indexOf("await refuseOneClassADayConflict(bookingSettlementPlan.seats)") <
      checkout.indexOf("stripe.paymentIntents.create("),
    "the check runs before a payment is created"
  )
  assert.match(
    checkout,
    /catch \(error\) \{\s*await releasePromotionReservation[\s\S]*?await releaseSpecialOfferReservation[\s\S]*?if \(error instanceof OneClassADayError\) \{\s*return NextResponse\.json\(\{ error: error\.message, code: error\.code \}, \{ status: 400 \}\)/,
    "a refused checkout releases its holds and says why"
  )
  assert.match(checkout, /seat\.creditFunding === "EXISTING"/)
}

// Payments that went through are never refused by the rule: settlements don't ask for it.
for (const path of [
  "src/lib/booking-payment-settlement.ts",
  "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
  "src/app/api/mobile/schedule/confirm-payment/route.ts",
  "src/lib/mobile-saved-card-webhook-recovery.ts",
  "src/lib/client-booking-plans.ts",
  "src/lib/credit-purchase-settlement.ts",
  "src/lib/manual-credit-adjustment.ts",
]) {
  assert.doesNotMatch(read(path), /enforceOneClassADay/, `${path} settles without the one-class-a-day rule`)
}

// The offer says so before anyone buys.
{
  const flow = read("src/lib/special-offer-flow.ts")
  assert.match(flow, /\(one class a day\)/)
}

console.log("one class a day credits logic: ok")
