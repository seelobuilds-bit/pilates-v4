import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  applyDiscountToBookingCashAllocations,
  buildBookingCashAllocations,
  findBookingCashAllocationMinor,
  isLegacyBenefitPaymentAllocationAmbiguous,
  parseBookingCashAllocations,
  resolveRefundableBookingCashMinor,
} from "../../src/lib/booking-cash-allocation"

const allocations = buildBookingCashAllocations({
  seats: [
    { classSessionId: "class_a", seatNumber: 1, priceMajor: 17 },
    { classSessionId: "class_a", seatNumber: 2, priceMajor: 17 },
    { classSessionId: "class_b", seatNumber: 1, priceMajor: 24 },
  ],
  creditFundedSeatCount: 1,
  currency: "eur",
})

assert.deepEqual(allocations, [
  { classSessionId: "class_a", seatNumber: 1, amountMinor: 0 },
  { classSessionId: "class_a", seatNumber: 2, amountMinor: 1_700 },
  { classSessionId: "class_b", seatNumber: 1, amountMinor: 2_400 },
])
const discountedAllocations = applyDiscountToBookingCashAllocations(
  [
    { classSessionId: "class_a", seatNumber: 1, amountMinor: 1_700 },
    { classSessionId: "class_a", seatNumber: 2, amountMinor: 1_700 },
    { classSessionId: "class_b", seatNumber: 1, amountMinor: 2_400 },
  ],
  1_160
)
assert.equal(
  discountedAllocations.reduce((sum, entry) => sum + entry.amountMinor, 0),
  4_640,
  "promotion allocation must equal the discounted PaymentIntent amount"
)
assert.deepEqual(
  discountedAllocations.map((entry) => entry.amountMinor),
  [1_360, 1_360, 1_920],
  "discounts should be allocated proportionally and deterministically across cash seats"
)
assert.equal(findBookingCashAllocationMinor(allocations, "class_b", 1), 2_400)
assert.equal(findBookingCashAllocationMinor(null, "class_b", 1), null)
assert.throws(
  () =>
    parseBookingCashAllocations([
      allocations[0],
      allocations[0],
    ]),
  /duplicate seat/
)
assert.equal(
  resolveRefundableBookingCashMinor({
    cashPaidAmountMinor: 1_700,
    paymentAmountMinor: 4_100,
    paymentBookingCount: 3,
  }),
  1_700
)
assert.equal(
  resolveRefundableBookingCashMinor({
    cashPaidAmountMinor: null,
    paymentAmountMinor: 2_400,
    paymentBookingCount: 1,
  }),
  2_400
)
assert.equal(
  resolveRefundableBookingCashMinor({
    cashPaidAmountMinor: null,
    paymentAmountMinor: 4_100,
    paymentBookingCount: 3,
  }),
  null,
  "historical shared payments must not use the old averaged paidAmount"
)
assert.equal(
  isLegacyBenefitPaymentAllocationAmbiguous({
    cashPaidAmountMinor: null,
    paymentCreditGrantCount: 1,
    hasSpentCreditLedger: false,
  }),
  true,
  "a legacy entitlement purchase must not be inferred as cash for its first booking"
)
assert.equal(
  isLegacyBenefitPaymentAllocationAmbiguous({
    cashPaidAmountMinor: 1_700,
    paymentCreditGrantCount: 1,
    hasSpentCreditLedger: false,
  }),
  false,
  "an exact seat-level cash allocation remains refundable"
)
assert.equal(
  isLegacyBenefitPaymentAllocationAmbiguous({
    cashPaidAmountMinor: null,
    paymentCreditGrantCount: 1,
    hasSpentCreditLedger: true,
  }),
  false,
  "an exact booking credit debit remains a credit cancellation"
)

const root = process.cwd()
const source = (path: string) => readFileSync(join(root, path), "utf8")
const createIntent = source("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
const creditBooking = source("src/app/api/booking/[subdomain]/book/route.ts")
const confirmWeb = source("src/app/api/booking/[subdomain]/confirm-payment/route.ts")
const confirmMobile = source("src/app/api/mobile/schedule/confirm-payment/route.ts")
const webhook = source("src/app/api/webhooks/stripe/route.ts")
const webCancel = source("src/app/api/booking/[subdomain]/my-bookings/[bookingId]/route.ts")
const mobileCancel = source("src/app/api/mobile/schedule/cancel/route.ts")
const directBookingPage = source("src/app/(booking)/[subdomain]/book/page.tsx")
const embeddedBookingPage = source("src/app/(booking)/[subdomain]/embed/page.tsx")

assert.match(createIntent, /bookingCashAllocations/)
assert.match(creditBooking, /cashPaidAmountMinor: 0/)
assert.match(confirmWeb, /cashPaidAmountMinor/)
assert.match(confirmMobile, /cashPaidAmountMinor/)
assert.match(webhook, /findBookingCashAllocationMinor/)
for (const bookingPage of [directBookingPage, embeddedBookingPage]) {
  assert.match(
    bookingPage,
    /Using \$\{existingCreditsAppliedForCheckout\} class credit/,
    "mixed-credit messaging must show the number of credits actually applied"
  )
  assert.match(
    bookingPage,
    /globalThis\.location\.assign\(`/,
    "starting another booking must clear completed checkout state with a fresh navigation"
  )
}
for (const route of [webCancel, mobileCancel]) {
  assert.match(route, /grantDirectPaymentCancellationCredit/)
  assert.match(route, /PAYMENT_NOT_CREDIT_ELIGIBLE/)
  assert.match(route, /BENEFIT_PAYMENT_ALLOCATION_UNKNOWN/)
  assert.match(route, /existingRefundAttempt\.amountMinor/)
  assert.doesNotMatch(route, /cumulativeRefundedAmount/)
}

console.log("Booking cash allocation logic passed")
