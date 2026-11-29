import assert from "node:assert/strict"
import {
  bookingCashValue,
  bookingMoneyIn,
  buildClassLines,
  buildProfitPerClassReport,
  buildRunningCostPool,
  creditUnitValue,
  daysInclusive,
  instructorPayForClass,
  keptShareOfPayment,
  regularCostForDays,
  runningCostRates,
  staffRunningCostForDays,
  type ProfitBooking,
  type ProfitCreditGrant,
  type ProfitSession,
  type ProfitWageProfile,
} from "../../src/lib/reporting/profit-per-class"

const close = (actual: number, expected: number, message?: string) =>
  assert.ok(Math.abs(actual - expected) < 0.005, `${message ?? "value"}: expected ${expected}, got ${actual}`)

function grant(extra: Partial<ProfitCreditGrant>): ProfitCreditGrant {
  return { id: "g", kind: "PACK", status: "ACTIVE", totalCredits: 10, amountPaid: 150, currency: "eur", keptShare: 1, ...extra }
}

function booking(extra: Partial<ProfitBooking>): ProfitBooking {
  return {
    id: "b",
    classSessionId: "s1",
    status: "CONFIRMED",
    cashPaidAmountMinor: null,
    paidAmount: null,
    payment: null,
    bookingRefundedMinor: 0,
    creditUses: [],
    cancellationCreditIssued: false,
    ...extra,
  }
}

function session(extra: Partial<ProfitSession> = {}): ProfitSession {
  return {
    id: "s1",
    startTime: new Date("2026-11-16T07:00:00.000Z"), // Mon 07:00 in Dublin
    endTime: new Date("2026-11-16T07:50:00.000Z"),
    capacity: 10,
    timeZone: "Europe/Dublin",
    classTypeId: "reformer",
    classTypeName: "Reformer",
    classTypeDurationMinutes: 50,
    teacherId: "t1",
    teacherName: "Amelia Ross",
    locationId: "clane",
    locationName: "Clane",
    ...extra,
  }
}

function wage(extra: Partial<ProfitWageProfile>): ProfitWageProfile {
  return {
    teacherId: "t1",
    locationId: null,
    payType: "PER_CLASS",
    hourlyRateMinor: null,
    perClassRateMinor: 3000,
    annualSalaryMinor: null,
    employerCostPercent: 0,
    countClassesAsHours: true,
    currency: "eur",
    startDate: null,
    endDate: null,
    isActive: true,
    otherHoursInRange: 0,
    ...extra,
  }
}

// --- Payments kept after refunds
assert.equal(keptShareOfPayment({ amount: 3200, status: "SUCCEEDED", refundedAmount: 0 }), 1)
assert.equal(keptShareOfPayment({ amount: 3200, status: "PARTIALLY_REFUNDED", refundedAmount: 800 }), 0.75)
assert.equal(keptShareOfPayment({ amount: 3200, status: "REFUNDED", refundedAmount: 3200 }), 0)
assert.equal(keptShareOfPayment({ amount: 3200, status: "PENDING", refundedAmount: 0 }), 0, "an unpaid checkout brings nothing in")
// Two €10 places in one checkout, one refunded on its own: the other place keeps all its money.
assert.equal(keptShareOfPayment({ amount: 2000, status: "PARTIALLY_REFUNDED", refundedAmount: 1000, bookingTiedRefundedAmount: 1000 }), 1)
assert.equal(keptShareOfPayment({ amount: 2000, status: "PARTIALLY_REFUNDED", refundedAmount: 1500, bookingTiedRefundedAmount: 1000 }), 0.5)

// --- What one credit is worth
close(creditUnitValue(grant({})), 15, "a 10-class pack for €150 is €15 a class")
close(creditUnitValue(grant({ keptShare: 0.5 })), 7.5, "half refunded pack")
assert.equal(creditUnitValue(grant({ status: "REFUNDED" })), 0, "refunded pack")
assert.equal(creditUnitValue(grant({ amountPaid: null })), 0, "free credits (staff top-ups, gifts with no price)")
close(creditUnitValue(grant({ kind: "MEMBERSHIP", amountPaid: 100, totalCredits: 30, classesBookedWithIt: 5 })), 20, "€100 membership month and 5 classes booked = €20 each")
assert.equal(creditUnitValue(grant({ kind: "MEMBERSHIP", amountPaid: 100, classesBookedWithIt: 0 })), 0)
close(
  creditUnitValue(grant({ kind: "REFUND", amountPaid: null, totalCredits: 1, replacedPlaceValue: { amount: 32, currency: "gbp" } })),
  32,
  "a cancellation credit carries the drop-in price"
)

// --- Drop-in cash
const paid = { currency: "eur", status: "SUCCEEDED", keptShare: 1 }
close(bookingCashValue({ cashPaidAmountMinor: 2500, paidAmount: 99, payment: paid, bookingRefundedMinor: 0 }), 25, "exact cash wins over the old field")
close(bookingCashValue({ cashPaidAmountMinor: null, paidAmount: 32, payment: paid, bookingRefundedMinor: 0 }), 32)
close(bookingCashValue({ cashPaidAmountMinor: null, paidAmount: 32, payment: paid, bookingRefundedMinor: 1200 }), 20, "refund for this place")
close(bookingCashValue({ cashPaidAmountMinor: null, paidAmount: 32, payment: { ...paid, keptShare: 0.5 }, bookingRefundedMinor: 0 }), 16)
assert.equal(bookingCashValue({ cashPaidAmountMinor: 0, paidAmount: 32, payment: paid, bookingRefundedMinor: 0 }), 0, "paid by credit")
assert.equal(bookingCashValue({ cashPaidAmountMinor: null, paidAmount: 32, payment: null, bookingRefundedMinor: 0 }), 0, "no payment at all")
assert.equal(
  bookingCashValue({ cashPaidAmountMinor: null, paidAmount: 150, payment: paid, bookingRefundedMinor: 0, legacyBenefitPayment: true }),
  0,
  "an older pack-and-book checkout never puts the pack price on one class"
)

// --- Money in per booking
const grants = new Map<string, ProfitCreditGrant>([
  ["pack", grant({ id: "pack" })],
  ["member", grant({ id: "member", kind: "MEMBERSHIP", amountPaid: 100, classesBookedWithIt: 4 })],
  ["gbp", grant({ id: "gbp", currency: "gbp", amountPaid: 85, totalCredits: 1 })],
])
close(bookingMoneyIn(booking({ creditUses: [{ grantId: "pack", credits: 1 }] }), grants, "eur"), 15)
close(bookingMoneyIn(booking({ creditUses: [{ grantId: "member", credits: 1 }] }), grants, "eur"), 25)
close(bookingMoneyIn(booking({ creditUses: [{ grantId: "pack", credits: 2 }] }), grants, "eur"), 30, "two places on one booking")
assert.equal(bookingMoneyIn(booking({ creditUses: [{ grantId: "pack", credits: 0 }] }), grants, "eur"), 0, "credit given back")
close(bookingMoneyIn(booking({ creditUses: [{ grantId: "gbp", credits: 1 }] }), grants, "eur"), 100, "£85 shown in euro at the Reports rate")
// Late cancel: credit kept, so the money counts. In-time cancel of a drop-in: money moved to a credit.
close(bookingMoneyIn(booking({ status: "CANCELLED", creditUses: [{ grantId: "pack", credits: 1 }] }), grants, "eur"), 15)
assert.equal(
  bookingMoneyIn(booking({ status: "CANCELLED", paidAmount: 32, payment: paid, cancellationCreditIssued: true }), grants, "eur"),
  0
)
close(bookingMoneyIn(booking({ status: "CANCELLED", paidAmount: 32, payment: paid }), grants, "eur"), 32, "late cancel of a drop-in, money kept")
assert.equal(
  bookingMoneyIn(booking({ status: "CANCELLED", creditUses: [{ grantId: "pack", credits: 1 }], cancellationCreditIssued: true }), grants, "eur"),
  0,
  "older in-time cancel: the pack debit stays but a cancellation credit carries the money on"
)

// --- Instructor pay
const fifty = session()
close(instructorPayForClass({ session: fifty, localDate: "2026-11-16", attended: 8, moneyIn: 200, currency: "eur", wageProfile: wage({}), payRate: null }).amount, 30)
close(
  instructorPayForClass({ session: fifty, localDate: "2026-11-16", attended: 8, moneyIn: 200, currency: "eur", wageProfile: wage({ employerCostPercent: 11.05 }), payRate: null }).amount,
  33.315,
  "employer's PRSI on top"
)
close(
  instructorPayForClass({
    session: fifty,
    localDate: "2026-11-16",
    attended: 8,
    moneyIn: 200,
    currency: "eur",
    wageProfile: wage({ payType: "HOURLY", hourlyRateMinor: 2400 }),
    payRate: null,
  }).amount,
  20,
  "€24 an hour for a 50-minute class"
)
assert.equal(
  instructorPayForClass({ session: fifty, localDate: "2026-11-16", attended: 8, moneyIn: 200, currency: "eur", wageProfile: wage({ payType: "SALARY", annualSalaryMinor: 3_000_000 }), payRate: null }).amount,
  0,
  "salaried pay sits in running costs"
)
assert.equal(
  instructorPayForClass({ session: fifty, localDate: "2026-11-16", attended: 8, moneyIn: 200, currency: "eur", wageProfile: wage({ endDate: "2026-11-01" }), payRate: null }).source,
  "none",
  "a wage profile that ended before the class doesn't count"
)
const rate = (type: string, value: number, classTypeRates: Record<string, number> | null = null) => ({ teacherId: "t1", type, rate: value, classTypeRates })
close(instructorPayForClass({ session: fifty, localDate: "2026-11-16", attended: 8, moneyIn: 200, currency: "eur", wageProfile: null, payRate: rate("PER_CLASS", 35) }).amount, 35)
close(
  instructorPayForClass({ session: fifty, localDate: "2026-11-16", attended: 8, moneyIn: 200, currency: "eur", wageProfile: null, payRate: rate("PER_CLASS", 35, { reformer: 40 }) }).amount,
  40,
  "class type override"
)
close(instructorPayForClass({ session: fifty, localDate: "2026-11-16", attended: 8, moneyIn: 200, currency: "eur", wageProfile: null, payRate: rate("PER_HOUR", 30) }).amount, 25)
close(instructorPayForClass({ session: fifty, localDate: "2026-11-16", attended: 8, moneyIn: 200, currency: "eur", wageProfile: null, payRate: rate("PER_STUDENT", 4) }).amount, 32)
close(instructorPayForClass({ session: fifty, localDate: "2026-11-16", attended: 8, moneyIn: 200, currency: "eur", wageProfile: null, payRate: rate("PERCENTAGE", 40) }).amount, 80)
assert.equal(instructorPayForClass({ session: fifty, localDate: "2026-11-16", attended: 8, moneyIn: 200, currency: "eur", wageProfile: null, payRate: null }).source, "none")

// --- Running costs
assert.equal(daysInclusive("2026-11-01", "2026-11-30"), 30)
assert.equal(daysInclusive("2026-11-02", "2026-11-01"), 0)
const rent = { category: "RENT", amountMinor: 365_000, currency: "eur", frequency: "MONTHLY", startDate: "2026-01-01", endDate: null, isActive: true, locationId: "clane" }
close(regularCostForDays(rent, "2026-11-01", "2026-11-30") / 100, 3600, "€3,650 a month = €120 a day, 30 days")
close(regularCostForDays({ ...rent, frequency: "WEEKLY", amountMinor: 70_000 }, "2026-11-01", "2026-11-14") / 100, 1400)
close(regularCostForDays({ ...rent, startDate: "2026-11-21" }, "2026-11-01", "2026-11-30") / 100, 1200, "only from its first payment")
assert.equal(regularCostForDays({ ...rent, isActive: false }, "2026-11-01", "2026-11-30"), 0, "stopped with no end date")
close(
  staffRunningCostForDays(wage({ teacherId: null, payType: "SALARY", annualSalaryMinor: 3_650_000, employerCostPercent: 10 }), "2026-11-01", "2026-11-30") / 100,
  3300,
  "€36,500 a year = €100 a day, plus 10%"
)
close(staffRunningCostForDays(wage({ payType: "PER_CLASS", hourlyRateMinor: 1500, otherHoursInRange: 4 }), "2026-11-01", "2026-11-30") / 100, 60, "hours not teaching")

const pool = buildRunningCostPool({
  from: "2026-11-01",
  to: "2026-11-30",
  currency: "eur",
  regularCosts: [
    rent,
    { ...rent, category: "WAGES", locationId: null }, // left out: instructor pay is counted per class
    { ...rent, category: "SOFTWARE", amountMinor: 36_500, locationId: null },
    { ...rent, category: "LOAN", amountMinor: 73_000, locationId: "bray" }, // Reformer finance counts
  ],
  paidCosts: [
    { category: "EQUIPMENT", amountMinor: 50_000, currency: "eur", date: "2026-11-10", recurringCostId: null, locationId: null },
    { category: "RENT", amountMinor: 365_000, currency: "eur", date: "2026-11-01", recurringCostId: "rent", locationId: "clane" }, // the rent's own payment
    { category: "TAX", amountMinor: 99_999, currency: "eur", date: "2026-11-10", recurringCostId: null, locationId: null },
    { category: "OTHER", amountMinor: 10_000, currency: "eur", date: "2026-10-31", recurringCostId: null, locationId: null }, // before the dates
  ],
  wageProfiles: [],
})
close(pool.byLocation.get("clane") ?? 0, 3600)
close(pool.byLocation.get("bray") ?? 0, 720, "€730 a month of Reformer finance over 30 days")
close(pool.studioWide, 360 + 500, "software spread by day + equipment bought in the dates")
assert.equal(pool.anythingEntered, true)

const rates = runningCostRates(pool, new Map([["clane", 30], ["bray", 10]]))
close(rates.perHour("clane"), 860 / 40 + 3600 / 30)
close(rates.perHour("bray"), 860 / 40 + 720 / 10)
assert.equal(rates.unshared, 0)
const ratesNoClaneClasses = runningCostRates(pool, new Map([["bray", 10]]))
close(ratesNoClaneClasses.unshared, 3600, "a location's costs with no classes there can't be shared out")
close(ratesNoClaneClasses.perHour("bray"), 860 / 10 + 720 / 10)

// --- Whole report: two classes, one losing money
const lines = buildClassLines({
  sessions: [session(), session({ id: "s2", startTime: new Date("2026-11-18T19:00:00.000Z"), endTime: new Date("2026-11-18T19:50:00.000Z"), classTypeId: "mat", classTypeName: "Mat" })],
  bookings: [
    ...Array.from({ length: 8 }, (_, index) => booking({ id: `a${index}`, creditUses: [{ grantId: "pack", credits: 1 }] })),
    booking({ id: "c1", classSessionId: "s2", paidAmount: 20, payment: paid }),
    booking({ id: "c2", classSessionId: "s2", status: "CANCELLED", paidAmount: 20, payment: paid, cancellationCreditIssued: true }),
  ],
  grants,
  currency: "eur",
  wageProfileByTeacher: new Map([["t1", wage({})]]),
  payRateByTeacher: new Map(),
  runningCostPerHour: () => 12,
})
assert.equal(lines[0].attended, 8)
assert.equal(lines[0].fillPercent, 80)
close(lines[0].moneyIn, 120)
close(lines[0].runningCost, 10, "50 minutes at €12 an hour")
close(lines[0].profit, 80)
assert.equal(lines[1].attended, 1, "the cancelled place doesn't count as attended")
close(lines[1].moneyIn, 20)
close(lines[1].profit, 20 - 30 - 10)

const report = buildProfitPerClassReport({ lines, currency: "eur", runningCosts: { total: 20, unshared: 0, anythingEntered: true } })
assert.equal(report.byClassType[0].label, "Mat", "weakest first")
assert.equal(report.byClassType[0].isLoss, true)
assert.equal(report.byClassType[0].marginPercent, -100)
assert.equal(report.byClassType[1].marginPercent, 67)
assert.equal(report.bySlot.map((row) => row.label).join(", "), "Wed 19:00, Mon 07:00")
close(report.totals.profit, 60)
assert.equal(report.totals.fillPercent, 45)
assert.equal(report.classes[0].detail, "Amelia Ross · Clane")
assert.equal(report.instructorsWithoutPay.length, 0)

const unpaid = buildProfitPerClassReport({
  lines: lines.map((line) => ({ ...line, instructorPaySource: "none" as const, instructorCost: 0 })),
  currency: "eur",
  runningCosts: { total: 0, unshared: 0, anythingEntered: false },
})
assert.deepEqual(unpaid.instructorsWithoutPay, [{ teacherId: "t1", name: "Amelia Ross", classes: 2 }])

console.log("profit per class logic: all checks passed")
