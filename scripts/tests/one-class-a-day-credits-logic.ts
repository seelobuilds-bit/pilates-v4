import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  addDaysToDayKey,
  classDayOf,
  oneClassADayMessage,
  oneClassADayStaffMessage,
  OneClassADayError,
  OneClassADayTracker,
  ONE_CLASS_A_DAY_CODE,
  orderForSpend,
  passTermsForOffer,
} from "../../src/lib/one-class-a-day-credits"
import { BOOKING_CREDIT_DEBIT_REVERSAL_REASON } from "../../src/lib/location-scoped-credits"
import { buildSpecialOfferPackOffer } from "../../src/lib/special-offer-flow"

// Unlimited passes (Tommy and Charlie, 25 Nov 2026): credits from an "unlimited for N days" special
// offer (Reformed's "Refer a friend") pay for one place per class day, within the N days that start
// with the member's first booked class. The database end to end test is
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
  assert.deepEqual(classDayOf(row("2026-11-29T11:30:00.000Z")), {
    dayKey: "2026-11-29",
    dayLabel: "Sunday 29 November",
    timeZone: "Europe/Dublin",
  })
  // 23:30 UTC in July is 00:30 the next morning in Dublin.
  assert.equal(classDayOf(row("2026-07-04T23:30:00.000Z")).dayKey, "2026-07-05")
  // A class's own time zone wins over the location's.
  assert.equal(classDayOf(row("2026-11-29T23:30:00.000Z", "Australia/Sydney")).dayKey, "2026-11-30")
  assert.equal(addDaysToDayKey("2026-11-25", 13), "2026-12-08", "14 days from 25 November end on 8 December")
  assert.equal(addDaysToDayKey("2026-12-25", 13), "2027-01-07")
}

// What people read.
{
  const dayUsed = { title: "Refer a friend", reason: "DAY_USED" as const, dayLabel: "Sunday 29 November" }
  assert.equal(
    oneClassADayMessage(dayUsed),
    "Your Refer a friend pass covers one class a day, so it can't pay for another place on Sunday 29 November. You can still pay for this place by card."
  )
  assert.equal(
    oneClassADayStaffMessage(dayUsed),
    "This client's Refer a friend pass covers one class a day, so it can't pay for another place on Sunday 29 November. Book that place without charge or by card instead."
  )
  const outside = {
    title: "Refer a friend",
    reason: "OUTSIDE_DAYS" as const,
    dayLabel: "Thursday 10 December",
    days: 14,
    firstDayLabel: "25 November",
    lastDayLabel: "8 December",
  }
  assert.equal(
    oneClassADayMessage(outside),
    "Your Refer a friend pass covers 14 days from your first class (25 November to 8 December), so it can't pay for a class on Thursday 10 December. You can still pay for this place by card."
  )
  assert.equal(
    oneClassADayStaffMessage(outside),
    "This client's Refer a friend pass covers 14 days from their first class (25 November to 8 December), so it can't pay for a class on Thursday 10 December. Book that place without charge or by card instead."
  )
  assert.match(oneClassADayMessage({ ...dayUsed, title: "Unlimited pass" }), /^Your Unlimited pass covers/, "no 'pass pass'")
  const error = new OneClassADayError({ grantId: "g", dayKey: "2026-11-29", ...dayUsed })
  assert.equal(error.code, ONE_CLASS_A_DAY_CODE)
  assert.equal(error.message, oneClassADayMessage(dayUsed))
}

// The planner. One place per day, and every class inside the 14 days that start with the first;
// other grants and places with no class day are never limited.
{
  const day = (dayKey: string, dayLabel = dayKey) => ({ dayKey, dayLabel, timeZone: "Europe/Dublin" })
  const passes = new Map([["pass", { title: "Refer a friend", days: 14 }]])
  const firstClass = day("2026-11-25", "Wednesday 25 November")
  const tracker = new OneClassADayTracker(passes, new Map([["pass", new Map([[firstClass.dayKey, firstClass]])]]))
  assert.equal(tracker.limits("pass"), true)
  assert.equal(tracker.limits("pack"), false)
  assert.equal(tracker.check("pass", firstClass)?.reason, "DAY_USED", "25 November is already booked on the pass")
  assert.equal(tracker.check("pack", firstClass), null, "an ordinary pack is never limited")
  assert.equal(tracker.check("pass", null), null, "a spend with no class (a manual change) is not limited")
  assert.equal(tracker.check("pass", day("2026-12-08")), null, "8 December is the 14th day")
  const tooLate = tracker.check("pass", day("2026-12-09", "Wednesday 9 December"))
  assert.deepEqual(tooLate, {
    grantId: "pass",
    title: "Refer a friend",
    dayKey: "2026-12-09",
    dayLabel: "Wednesday 9 December",
    reason: "OUTSIDE_DAYS",
    days: 14,
    firstDayLabel: "25 November",
    lastDayLabel: "8 December",
  })
  // An earlier class can start the 14 days instead, while every class still fits in them.
  assert.equal(tracker.check("pass", day("2026-11-23")), null)
  tracker.take("pass", day("2026-12-05"))
  assert.equal(tracker.check("pass", day("2026-11-22")), null, "22 Nov to 5 Dec is exactly 14 days")
  assert.equal(tracker.check("pass", day("2026-11-21"))?.reason, "OUTSIDE_DAYS", "21 Nov to 5 Dec would be 15")
  tracker.take("pass", day("2026-11-30"))
  assert.equal(tracker.check("pass", day("2026-11-30"))?.reason, "DAY_USED", "a second place that day in the same booking")
  // Nothing booked yet: any day can be the first.
  const fresh = new OneClassADayTracker(passes)
  assert.equal(fresh.check("pass", day("2027-03-01")), null)
  // Read again under the lock: the same passes against what is booked now.
  assert.equal(fresh.withUsedDays(new Map([["pass", new Map([["2027-03-01", day("2027-03-01")]])]])).check("pass", day("2027-03-01"))?.reason, "DAY_USED")
}

// Bought from now on, a pass has no end date until its first class; the booking page says so.
{
  const pack = buildSpecialOfferPackOffer(
    { id: "o1", name: "Refer a friend", description: null, credits: 14, validityDays: 14, unlimited: true },
    { locationId: "donegal", amountMinor: 4900, currency: "eur" }
  )
  assert.equal(pack.expiresAfterDays, null, "no end date at purchase")
  assert.equal(pack.daysFromFirstClass, 14)
  assert.equal(pack.termsLabel, "Unlimited classes for 14 days from your first class (one class a day)")
  const ordinary = buildSpecialOfferPackOffer(
    { id: "o2", name: "Welcome back", description: null, credits: 4, validityDays: 35 },
    { locationId: "donegal", amountMinor: 6000, currency: "eur" }
  )
  assert.equal(ordinary.expiresAfterDays, 35, "ordinary offers still expire after their days")
  assert.equal("daysFromFirstClass" in ordinary, false)
  const panel = read("src/components/booking/booking-checkout-panel.tsx")
  assert.match(panel, /Your \$\{selectedPackOffer\.daysFromFirstClass\} days start with your first class, one class a day\./)
  assert.match(read("src/components/booking/booking-plan-selector.tsx"), /offer\.daysFromFirstClass \|\| offer\.expiresAfterDays/)
  assert.match(read("src/lib/booking-flow-config.ts"), /\.\.\.\(daysFromFirstClass \? \{ daysFromFirstClass \} : \{\}\)/, "the booking page keeps it")
}

// The nightly job: expires what is left once the days are over, never touching the end date.
{
  const vercel = JSON.parse(read("vercel.json")) as { crons: Array<{ path: string; schedule: string }> }
  assert.equal(vercel.crons.find((cron) => cron.path === "/api/cron/unlimited-passes")?.schedule, "20 0 * * *")
  const route = read("src/app/api/cron/unlimited-passes/route.ts")
  assert.match(route, /isCronSecretAuthorization\(request\.headers\.get\("authorization"\), process\.env\.CRON_SECRET\)/)
  assert.match(read("docs/operational-cron-inventory.md"), /\/api\/cron\/unlimited-passes/)
  const job = read("src/lib/unlimited-pass-expiry.ts")
  assert.match(job, /FOR UPDATE[\s\S]*findFinishedUnlimitedPasses\(tx, now, \[pass\.grantId\]\)/, "re-checked under the lock")
  const credits = read("src/lib/location-scoped-credits.ts")
  const expireNow = credits.slice(credits.indexOf("export async function expireClientCreditGrantNow"))
  const expireNowBody = expireNow.slice(0, expireNow.indexOf("\n}\n"))
  assert.match(expireNowBody, /data: \{ status: "EXPIRED", remainingCredits: 0 \}/)
  assert.doesNotMatch(expireNowBody, /expiresAt:/, "settlement re-checks a grant's end date, so it is never changed")
}

// A pass keeps the terms it was sold with: they are written on the offer's reservation.
{
  assert.deepEqual(passTermsForOffer({ unlimited: true, validityDays: 14 }), { unlimited: true, days: 14 })
  assert.deepEqual(passTermsForOffer({ unlimited: false, validityDays: 35 }), { unlimited: false, days: null })
  assert.deepEqual(passTermsForOffer({ validityDays: null }), { unlimited: false, days: null })
  const offers = read("src/lib/special-offers.ts")
  assert.match(offers, /passTerms: passTermsForOffer\(offer\)/, "written from the locked offer when it is reserved")
  const rule = read("src/lib/one-class-a-day-credits.ts")
  assert.match(rule, /CASE WHEN r\.metadata->'passTerms' IS NOT NULL/, "sold terms first, the offer as it is only for older sales")
  assert.doesNotMatch(rule, /AND o\.unlimited = true/, "never the live offer alone")
  // A cancellation that gives the credit back frees the day; a late one (credit kept) doesn't.
  assert.doesNotMatch(rule, /b\.status <> 'CANCELLED'/)
  // One pass that can't be expired doesn't stop the others.
  assert.match(read("src/lib/unlimited-pass-expiry.ts"), /\.catch\(\(error\) => \{\s*failed \+= 1/)
}

// Spend order: a pass counts as ending N days after its first class, or on its old end date if
// that comes first (passes sold before 25 Nov 2026); credits with no end date go last.
{
  const day = (dayKey: string) => ({ dayKey, dayLabel: dayKey, timeZone: "Europe/Dublin" })
  const tracker = new OneClassADayTracker(
    new Map([["pass", { title: "Refer a friend", days: 14 }], ["oldPass", { title: "Refer a friend", days: 14 }]])
  )
  const at = (iso: string) => new Date(iso)
  const grants = [
    { id: "pack", expiresAt: at("2027-02-01T00:00:00Z") },
    { id: "forever", expiresAt: null },
    { id: "pass", expiresAt: null },
    { id: "soon", expiresAt: at("2026-12-01T00:00:00Z") },
  ]
  // Booking 25 Nov: the pass would end 8 Dec, after "soon" (1 Dec) and before "pack" (1 Feb).
  assert.deepEqual(orderForSpend(grants, tracker, day("2026-11-25")).map((grant) => grant.id), ["soon", "pass", "pack", "forever"])
  const old = [
    { id: "pack", expiresAt: at("2026-12-05T00:00:00Z") },
    { id: "oldPass", expiresAt: at("2026-12-02T12:00:00Z") },
  ]
  assert.deepEqual(orderForSpend(old, tracker, day("2026-11-25")).map((grant) => grant.id), ["oldPass", "pack"], "its old end date (2 Dec) comes first")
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
  assert.match(move, /skipPassRules \? \{ skipOneClassADay: true \}/)
  assert.match(move, /const moved = await bookCredit\(target\.id\)/, "the move itself keeps the rules")
  assert.match(
    move,
    /let putBack = await bookCredit\(booking\.classSession\.id\)\s*if \(putBack\.kind === "ONE_CLASS_A_DAY"\) putBack = await bookCredit\(booking\.classSession\.id, true\)/,
    "putting a client back skips the rules only when they would refuse it"
  )
  // The credit chooser lists a pass in spend order, and not at all when it can't pay for the class.
  assert.match(
    read("src/app/api/booking/[subdomain]/booking-options/route.ts"),
    /buildCreditChoiceOptions\(await arrangeCreditChoicesForClass\(db, grants, classSession\.id\)\)/
  )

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
  assert.match(flow, /from your first class \(one class a day\)/)
}

console.log("one class a day credits logic: ok")
