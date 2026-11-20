import assert from "node:assert/strict"
import { buildRevenueSummary } from "../../src/lib/reporting/revenue-summary"
import {
  classifyRevenueSale,
  createRevenueSourceAccumulator,
  revenueCategoryFromProductName,
  revenueSaleFromDescription,
} from "../../src/lib/reporting/revenue-sources"
import {
  standalonePaymentRevenueSlices,
  type StandaloneReportPayment,
} from "../../src/lib/reporting/standalone-payments"
import { roundReportCurrencyBucketsToAggregate } from "../../src/lib/reporting/currency-conversion"

// --- What one payment sold --------------------------------------------------------------------

const packGrant = { kind: "PACK", title: "10 Class Pack", totalCredits: 10 }

// A pack bought together with its first class is a pack sale, not a class sale (Tommy, Nov 2026:
// "Reformer Beginner" showed 39% of revenue because pack-and-book checkouts were named after the class).
assert.deepEqual(
  classifyRevenueSale({ saleBookingType: "pack", saleName: "10 Class Pack", creditGrants: [packGrant], hasBookings: true }),
  { category: "pack", product: "10 Class Pack" }
)
assert.deepEqual(
  classifyRevenueSale({ saleBookingType: "intro", saleName: "Intro Offer", creditGrants: [{ kind: "PACK", title: "Intro Offer", totalCredits: 4 }], hasBookings: true }),
  { category: "intro", product: "Intro Offer" }
)
assert.deepEqual(
  classifyRevenueSale({ saleBookingType: "recurring", saleName: "4 Class Membership", creditGrants: [{ kind: "MEMBERSHIP", title: "4 Class Membership", totalCredits: 4 }], hasBookings: true }),
  { category: "membership", product: "4 Class Membership" }
)
// A class paid for on its own is named after its class.
assert.deepEqual(classifyRevenueSale({ saleBookingType: "single", hasBookings: true }), { category: "dropin", product: null })
assert.deepEqual(classifyRevenueSale({ hasBookings: true }), { category: "dropin", product: null })
// ...also when it was cancelled and turned into a cancellation credit.
assert.deepEqual(
  classifyRevenueSale({ saleBookingType: "single", creditGrants: [{ kind: "REFUND", title: "Cancellation credit", totalCredits: 1 }], hasBookings: true }),
  { category: "dropin", product: null }
)
// A single credit bought for later is a product of its own.
assert.deepEqual(
  classifyRevenueSale({ origin: "CREDIT_PURCHASE", saleBookingType: "single", salePurchaseKind: "credits_only", saleName: "Single Class Credit", creditGrants: [{ kind: "PACK", title: "Single Class Credit", totalCredits: 1 }], hasBookings: false }),
  { category: "dropin", product: "Single Class Credit" }
)
// Membership renewals carry no purchase plan, only the membership's credits.
assert.deepEqual(
  classifyRevenueSale({ origin: "MEMBERSHIP", creditGrants: [{ kind: "MEMBERSHIP", title: "8 Class Membership", totalCredits: 8 }], hasBookings: false }),
  { category: "membership", product: "8 Class Membership" }
)
assert.deepEqual(
  classifyRevenueSale({ origin: "MEMBERSHIP", description: "4 Class Membership - Enniskillen", hasBookings: false }),
  { category: "membership", product: "4 Class Membership" }
)
// Gift vouchers.
assert.deepEqual(
  classifyRevenueSale({ origin: "GIFT", description: "Gift: 8 Class Pack - Riverflow", hasBookings: false }),
  { category: "gift", product: "8 Class Pack" }
)
assert.deepEqual(
  classifyRevenueSale({ origin: "GIFT", creditGrants: [{ kind: "GIFT", title: "20 Class Pack", totalCredits: 20 }], hasBookings: false }),
  { category: "gift", product: "20 Class Pack" }
)
// A pack credit purchase without a plan falls back to the product's name.
assert.deepEqual(
  classifyRevenueSale({ origin: "CREDIT_PURCHASE", creditGrants: [{ kind: "PACK", title: "Intro offer- 4 Class Pass", totalCredits: 4 }], hasBookings: false }),
  { category: "intro", product: "Intro offer- 4 Class Pass" }
)
// Payments with nothing to go on are grouped by kind, never by free text: staff type these
// descriptions and they can hold a customer's name (independent review, 20 Nov 2026).
assert.deepEqual(
  classifyRevenueSale({ origin: "INSTRUCTOR_CHARGE", description: "Private session for Jane", hasBookings: false }),
  { category: "other", product: "Charged by an instructor" }
)
assert.deepEqual(
  classifyRevenueSale({ origin: "INSTRUCTOR_CHARGE", description: "Drop-in - Mary Murphy", hasBookings: false }),
  { category: "other", product: "Charged by an instructor" }
)
assert.deepEqual(
  classifyRevenueSale({ origin: "TAP_TO_PAY", description: "Single class - John Smith", hasBookings: false }),
  { category: "other", product: "Card payments at the desk" }
)
assert.deepEqual(
  classifyRevenueSale({ origin: "MANUAL", description: "10 Class Pack - paid cash, Ann Byrne", hasBookings: false }),
  { category: "other", product: "Payments added by hand" }
)
assert.deepEqual(classifyRevenueSale({ origin: "STORE", description: "Grip socks for Ann", hasBookings: false }), {
  category: "store",
  product: "Shop sales",
})
// The video library's checkouts are recorded as in-app purchases.
assert.deepEqual(classifyRevenueSale({ origin: "IN_APP_PURCHASE", description: "Online Membership - monthly", hasBookings: false }), {
  category: "vault",
  product: "Online Membership",
})
assert.deepEqual(classifyRevenueSale({ origin: "IN_APP_PURCHASE", description: "Studio At Home Pass - yearly", hasBookings: false }), {
  category: "vault",
  product: "Studio At Home Pass",
})
assert.deepEqual(classifyRevenueSale({ origin: "IN_APP_PURCHASE", description: "Intro to Reformer - Online course", hasBookings: false }), {
  category: "vault",
  product: "Intro to Reformer - Online course",
})
assert.deepEqual(classifyRevenueSale({ origin: "IN_APP_PURCHASE", description: "Vault subscription renewal", hasBookings: false }), {
  category: "vault",
  product: "Video subscription renewals",
})
assert.deepEqual(
  classifyRevenueSale({ origin: "BOOKING", salePlanKind: "provider_vault_course", description: "Mat basics", hasBookings: false }),
  { category: "vault", product: "Mat basics" }
)
assert.deepEqual(classifyRevenueSale({ origin: "VAULT", description: "Pilates at home", hasBookings: false }), {
  category: "vault",
  product: "Pilates at home",
})

// Older descriptions (and sales imported from LegitFit).
assert.deepEqual(revenueSaleFromDescription("LegitFit Package: 10 Class Pass (Enniskillen)"), { category: "pack", product: "10 Class Pass" })
assert.deepEqual(revenueSaleFromDescription("LegitFit Package: Reformed 1 Class Pass (Donegal Town)"), { category: "dropin", product: "Reformed 1 Class Pass" })
assert.deepEqual(
  revenueSaleFromDescription("LegitFit Membership final delta: Reformed Membership- 4 classes (Enniskillen). Source LegitFit payment abc_123."),
  { category: "membership", product: "Reformed Membership- 4 classes" }
)
assert.deepEqual(revenueSaleFromDescription("LegitFit Booking: Reformer x Glo Sauna (Enniskillen)"), { category: "dropin", product: "Reformer x Glo Sauna" })
assert.deepEqual(revenueSaleFromDescription("Reformer Beginner - Intro Offer"), { category: "intro", product: "Intro Offer" })
assert.deepEqual(revenueSaleFromDescription("Intro Offer - Riverflow"), { category: "intro", product: "Intro Offer" })
assert.deepEqual(revenueSaleFromDescription("Beginner Reformer - 10 Class Pack"), { category: "pack", product: "10 Class Pack" })
assert.deepEqual(revenueSaleFromDescription("Reformer Beginner - Single Class"), { category: "dropin", product: "Reformer Beginner" })
assert.equal(revenueSaleFromDescription("Something else entirely"), null)
assert.equal(
  classifyRevenueSale({ origin: "BOOKING", saleBookingType: "intro", description: "Reformer Beginner - Intro Offer", hasBookings: false }).category,
  "intro"
)

assert.equal(revenueCategoryFromProductName("Single Class Credit"), "dropin")
assert.equal(revenueCategoryFromProductName("1 Class Pass"), "dropin")
assert.equal(revenueCategoryFromProductName("Refer a friend", 14), "pack")
assert.equal(revenueCategoryFromProductName("Welcome Back: 4 classes", 4), "pack")
assert.equal(revenueCategoryFromProductName("12 Class Membership"), "membership")

// --- Payment slices carry the sale ------------------------------------------------------------

const beginner = { classType: { name: "Reformer Beginner" }, location: { id: "loc-enn", name: "Enniskillen" } }
const intermediate = { classType: { name: "Reformer Intermediate" }, location: { id: "loc-don", name: "Donegal Town" } }

const packAndBook: StandaloneReportPayment = {
  id: "pay-pack",
  amount: 8000,
  currency: "eur",
  status: "SUCCEEDED",
  refundedAmount: 0,
  description: "Reformer Beginner - 5 Class Pack",
  createdAt: new Date("2026-11-10T09:00:00.000Z"),
  origin: "BOOKING",
  saleBookingType: "pack",
  saleName: "5 Class Pack",
  bookingCashAllocations: [
    { classSessionId: "s1", seatNumber: 1, amountMinor: 0 },
    { classSessionId: "s1", seatNumber: 2, amountMinor: 0 },
  ],
  bookings: [
    { id: "b1", status: "CONFIRMED", paidAmount: 40, cashPaidAmountMinor: 0, classSessionId: "s1", seatNumber: 1, classSession: beginner },
    { id: "b2", status: "CONFIRMED", paidAmount: 40, cashPaidAmountMinor: 0, classSessionId: "s1", seatNumber: 2, classSession: beginner },
  ],
  creditGrants: [{ id: "g1", kind: "PACK", title: "5 Class Pack", totalCredits: 5, locationId: "loc-enn", location: { id: "loc-enn", name: "Enniskillen" } }],
}
const packSlices = standalonePaymentRevenueSlices(packAndBook, "net")
assert.equal(packSlices.reduce((sum, slice) => sum + slice.amount, 0), 80)
assert.ok(packSlices.every((slice) => slice.sourceCategory === "pack" && slice.sourceName === "5 Class Pack"))
// The location (and the old class-type breakdown) still follow the class that was booked.
assert.ok(packSlices.every((slice) => slice.locationName === "Enniskillen" && slice.classTypeName === "Reformer Beginner"))

const dropIn: StandaloneReportPayment = {
  id: "pay-drop",
  amount: 2200,
  currency: "eur",
  status: "SUCCEEDED",
  refundedAmount: 0,
  description: "Reformer Intermediate - Single Class",
  createdAt: new Date("2026-11-11T09:00:00.000Z"),
  origin: "BOOKING",
  bookings: [{ id: "b3", status: "CONFIRMED", paidAmount: 22, cashPaidAmountMinor: 2200, classSessionId: "s2", seatNumber: 1, classSession: intermediate }],
  creditGrants: [],
}
assert.deepEqual(
  standalonePaymentRevenueSlices(dropIn, "net").map((slice) => [slice.sourceCategory, slice.sourceName, slice.amount]),
  [["dropin", "Reformer Intermediate", 22]]
)

// A refund that cannot be matched to the payment's classes still comes off what was sold.
const refundedPack: StandaloneReportPayment = {
  ...packAndBook,
  id: "pay-pack-refunded",
  status: "PARTIALLY_REFUNDED",
  refunds: [{ amountMinor: 3000, status: "SUCCEEDED", bookingId: "not-in-this-payment" }],
}
const refundedSlices = standalonePaymentRevenueSlices(refundedPack, "net")
assert.equal(Number(refundedSlices.reduce((sum, slice) => sum + slice.amount, 0).toFixed(2)), 50)
assert.ok(refundedSlices.every((slice) => slice.sourceCategory === "pack" && slice.sourceName === "5 Class Pack"))

// A refund bigger than its class's share comes off the rest of the payment, never leaving a class
// below zero (independent review, 20 Nov 2026): EUR 40 for Reformer (30) and Mat (10), EUR 35 refunded
// against the Reformer booking.
const mat = { classType: { name: "Mat" }, location: { id: "loc-enn", name: "Enniskillen" } }
const twoClasses: StandaloneReportPayment = {
  id: "pay-two",
  amount: 4000,
  currency: "eur",
  status: "PARTIALLY_REFUNDED",
  refundedAmount: 35,
  refunds: [{ amountMinor: 3500, status: "SUCCEEDED", bookingId: "b-reformer" }],
  description: "Two classes",
  createdAt: new Date("2026-11-10T09:00:00.000Z"),
  origin: "BOOKING",
  bookings: [
    { id: "b-reformer", status: "CONFIRMED", paidAmount: 30, cashPaidAmountMinor: 3000, classSessionId: "s-a", seatNumber: 1, classSession: beginner },
    { id: "b-mat", status: "CONFIRMED", paidAmount: 10, cashPaidAmountMinor: 1000, classSessionId: "s-b", seatNumber: 1, classSession: mat },
  ],
  creditGrants: [],
}
const twoClassSlices = standalonePaymentRevenueSlices(twoClasses, "net")
const bySourceName = new Map<string, number>()
for (const slice of twoClassSlices) {
  bySourceName.set(slice.sourceName, Number(((bySourceName.get(slice.sourceName) || 0) + slice.amount).toFixed(2)))
}
assert.equal(Number(twoClassSlices.reduce((sum, slice) => sum + slice.amount, 0).toFixed(2)), 5)
assert.equal(bySourceName.get("Mat"), 5)
assert.ok(!bySourceName.get("Reformer Beginner"), "the refunded class is at zero, not below it")
assert.ok(Array.from(bySourceName.values()).every((amount) => amount >= 0))
// The class-type and location splits keep their "Unattributed refund" line, exactly as before.
assert.equal(
  Number(twoClassSlices.filter((slice) => slice.classTypeName === "Unattributed refund").reduce((sum, slice) => sum + slice.amount, 0).toFixed(2)),
  -5
)

// --- The summary --------------------------------------------------------------------------------

const membershipRenewal: StandaloneReportPayment = {
  id: "pay-renewal",
  amount: 7000,
  currency: "eur",
  status: "SUCCEEDED",
  refundedAmount: 0,
  description: "4 Class Membership - Enniskillen",
  createdAt: new Date("2026-11-12T09:00:00.000Z"),
  origin: "MEMBERSHIP",
  bookings: [],
  creditGrants: [{ id: "g2", kind: "MEMBERSHIP", title: "4 class membership", totalCredits: 4, locationId: "loc-enn", location: { id: "loc-enn", name: "Enniskillen" } }],
}
const membershipFirst: StandaloneReportPayment = {
  id: "pay-membership",
  amount: 7000,
  currency: "eur",
  status: "SUCCEEDED",
  refundedAmount: 0,
  description: "Reformer Beginner - 4 Class Membership",
  createdAt: new Date("2026-11-13T09:00:00.000Z"),
  origin: "BOOKING",
  saleBookingType: "recurring",
  saleName: "4 Class Membership",
  bookings: [{ id: "b4", status: "CONFIRMED", paidAmount: 70, cashPaidAmountMinor: 0, classSessionId: "s3", seatNumber: 1, classSession: beginner }],
  creditGrants: [{ id: "g3", kind: "MEMBERSHIP", title: "4 Class Membership", totalCredits: 4, locationId: "loc-enn", location: { id: "loc-enn", name: "Enniskillen" } }],
}

const summary = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  storeOrders: [
    {
      id: "order-1",
      paymentStatus: "paid",
      total: 15,
      paidAt: new Date("2026-11-14T10:00:00.000Z"),
      createdAt: new Date("2026-11-14T10:00:00.000Z"),
      store: { storeName: "Studio Shop" },
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "eur" },
    },
  ],
  standalonePayments: [packAndBook, dropIn, membershipRenewal, membershipFirst],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "eur",
  referenceDate: new Date("2026-11-20T12:00:00.000Z"),
})

assert.equal(summary.total, 257)
assert.deepEqual(
  summary.bySource.map((group) => [group.category, group.label, group.amount, group.sales]),
  [
    ["membership", "Memberships", 140, 2],
    ["pack", "Class packs", 80, 1],
    ["dropin", "Drop-in classes", 22, 1],
    ["store", "Shop", 15, 1],
  ]
)
// Names that differ only in capital letters are one product; the most used spelling is shown.
assert.deepEqual(summary.bySource[0].products, [{ name: "4 Class Membership", amount: 140, sales: 2 }])
assert.deepEqual(summary.bySource[2].products, [{ name: "Reformer Intermediate", amount: 22, sales: 1 }])
// Products add up to their group, and the groups to the headline.
for (const group of summary.bySource) {
  assert.equal(Number(group.products.reduce((sum, product) => sum + product.amount, 0).toFixed(2)), group.amount)
}
assert.equal(Number(summary.bySource.reduce((sum, group) => sum + group.amount, 0).toFixed(2)), summary.total)
// The class-type breakdown is unchanged.
assert.ok(summary.byClassType.some((row) => row.name === "Reformer Beginner"))

// A location filter keeps each sale under its product.
const enniskillen = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [packAndBook, dropIn, membershipRenewal, membershipFirst],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "eur",
  locationId: "loc-enn",
})
assert.deepEqual(
  enniskillen.bySource.map((group) => [group.category, group.amount]),
  [
    ["membership", 140],
    ["pack", 80],
  ]
)

// Currency conversion and rounding keep the parts equal to the whole.
const mixed = createRevenueSourceAccumulator()
mixed.add("pack", "10 Class Pack", 10.005, "a")
mixed.add("pack", "10 class pack", 10.005, "b")
mixed.add("intro", "Intro Offer", 0.333, "c")
const mixedGroups = mixed.build(roundReportCurrencyBucketsToAggregate)
assert.equal(mixedGroups[0].products.length, 1)
assert.equal(mixedGroups[0].sales, 2)
assert.equal(
  Number(mixedGroups.reduce((sum, group) => sum + group.amount, 0).toFixed(2)),
  Number((10.005 + 10.005 + 0.333).toFixed(2))
)

console.log("Reporting revenue sources logic passed")
