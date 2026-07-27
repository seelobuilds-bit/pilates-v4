import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  calculatePromotionDiscount,
  normalizePromotionCode,
  promotionPurchaseTypeFromBookingType,
  validatePromotionCode,
} from "../../src/lib/promotions"

assert.equal(normalizePromotionCode(" welcome-20 "), "WELCOME-20")
assert.equal(validatePromotionCode("first_visit"), "FIRST_VISIT")
assert.throws(() => validatePromotionCode("x"), /3-32 characters/)
assert.throws(() => validatePromotionCode("SAVE 20"), /3-32 characters/)

assert.deepEqual(
  calculatePromotionDiscount({
    subtotalMinor: 2500,
    discountType: "PERCENT_OFF",
    percentOff: 20,
    amountOffMinor: null,
  }),
  { discountAmountMinor: 500, finalAmountMinor: 2000 }
)
assert.throws(
  () =>
  calculatePromotionDiscount({
    subtotalMinor: 1000,
    discountType: "AMOUNT_OFF",
    percentOff: null,
    amountOffMinor: 1200,
  }),
  /minimum card payment/,
  "paid promotion checkouts must reject discounts that cannot create a valid PaymentIntent"
)
assert.equal(promotionPurchaseTypeFromBookingType("single"), "SINGLE")
assert.equal(promotionPurchaseTypeFromBookingType("recurring"), "MEMBERSHIP")
assert.throws(() => promotionPurchaseTypeFromBookingType("gift"), /cannot use/)

const paymentIntentRoute = readFileSync(
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "utf8"
)
assert.match(
  paymentIntentRoute,
  /promotionCode && rawUseCredit === true/,
  "server checkout must reject promotion and class-credit stacking"
)

for (const file of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
]) {
  const source = readFileSync(file, "utf8")
  assert.match(source, /effectiveUseCredit\) return/, `${file} should not auto-apply a promotion to credit checkout`)
  assert.match(source, /Turn off class credits before applying a discount code/, `${file} should explain credit/code exclusivity`)
}

console.log("Promotion pricing logic passed")
