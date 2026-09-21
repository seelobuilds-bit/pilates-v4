import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

for (const pagePath of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
]) {
  const page = read(pagePath)

  assert.match(
    page,
    /const allSelectedCreditSlotsAreFree\s*=\s*selectedCreditSlots\.length > 0\s*&&\s*selectedCreditSlots\.every\([\s\S]*resolveSlotSingleBookingPrice\(slot, studioData\) <= 0/,
    `${pagePath} should identify a free single-class selection independently of credit use`,
  )
  assert.match(
    page,
    /if \(bookingType === "single" && allSelectedCreditSlotsAreFree\) return/,
    `${pagePath} must not create a payment intent for a free class`,
  )
  assert.match(
    page,
    /const isNoPaymentSingleBooking\s*=\s*bookingType === "single"\s*&&\s*\(allSelectedCreditSlotsAreFree \|\| \(effectiveUseCredit && totalPrice <= 0\)\)/,
    `${pagePath} should share one decision for free and fully credit-funded bookings`,
  )
  assert.match(
    page,
    /studioData\?\.stripeEnabled && \(isCreditCheckout \|\| !isNoPaymentSingleBooking\)/,
    `${pagePath} should hide payment controls for a free class even when payments are enabled`,
  )
  assert.match(
    page,
    /!isCreditCheckout && \(!studioData\?\.stripeEnabled \|\| isNoPaymentSingleBooking\)/,
    `${pagePath} should expose the direct confirmation action for a free class`,
  )
  assert.match(
    page,
    /No card payment or class credit is required\./,
    `${pagePath} should explain that a free class preserves the client's credits`,
  )
}

const bookingRoute = read("src/app/api/booking/[subdomain]/book/route.ts")
assert.match(
  bookingRoute,
  /const shouldFundWithCredit = shouldUseCredit && allSelectedClassesArePaid/,
  "the direct booking endpoint must not consume a credit for a free class",
)
assert.match(
  bookingRoute,
  /const anySelectedClassNeedsPayment =\s*!shouldFundWithCredit && selectedSingleBookingPrices\.some\(\(price\) => price > 0\)\s*if \(amount > 0 \|\| anySelectedClassNeedsPayment\) \{\s*throw new Error\("Payment required"\)/,
  "a free class listed first must not let a paid class in the same request be booked without payment",
)

console.log("Free class booking regression checks passed")
