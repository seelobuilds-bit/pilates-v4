import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  calculatePromotionDiscount,
  normalizePromotionCode,
  promotionPurchaseTypeFromBookingType,
  validatePromotionCode,
} from "../../src/lib/promotions"
import { parsePromotionAdminFields } from "../../src/lib/promotion-admin"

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

const editablePromotion = parsePromotionAdminFields({
  name: "  Summer returners  ",
  description: "  Internal note  ",
  discountType: "AMOUNT_OFF",
  amountOffMajor: "12.50",
  currency: "EUR",
  minimumSubtotalMajor: "25",
  startsAt: "2026-08-01T09:00:00.000Z",
  endsAt: "2026-08-31T17:00:00.000Z",
  maxRedemptions: "100",
  maxRedemptionsPerClient: "2",
  newClientsOnly: true,
  appliesTo: ["SINGLE", "PACK", "PACK", "UNKNOWN"],
  locationIds: [" location-1 ", "location-1"],
  classTypeIds: ["class-type-1"],
})
assert.equal(editablePromotion.name, "Summer returners")
assert.equal(editablePromotion.description, "Internal note")
assert.equal(editablePromotion.amountOffMinor, 1250)
assert.equal(editablePromotion.minimumSubtotalMinor, 2500)
assert.equal(editablePromotion.currency, "eur")
assert.deepEqual(editablePromotion.appliesTo, ["SINGLE", "PACK"])
assert.deepEqual(editablePromotion.locationIds, ["location-1"])
assert.equal(editablePromotion.maxRedemptions, 100)
assert.equal(editablePromotion.maxRedemptionsPerClient, 2)
assert.equal(editablePromotion.newClientsOnly, true)
assert.throws(
  () => parsePromotionAdminFields({
    name: "Invalid percentage",
    discountType: "PERCENT_OFF",
    percentOff: 100,
    appliesTo: ["SINGLE"],
  }),
  /greater than 0 and less than 100/
)
assert.throws(
  () => parsePromotionAdminFields({
    name: "Invalid dates",
    discountType: "PERCENT_OFF",
    percentOff: 10,
    appliesTo: ["SINGLE"],
    startsAt: "2026-08-02T09:00:00.000Z",
    endsAt: "2026-08-01T09:00:00.000Z",
  }),
  /after the start date/
)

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
  // Reformed, 26 Sep 2026: a link code was checked while the plan was still
  // settling (a returning client's intro fallback priced at 5 x EUR 17 = EUR 85),
  // and the late answer was shown against the EUR 21 single class as EUR 72.25.
  assert.match(
    source,
    /if \(requestId !== promotionRequestIdRef\.current\) return/,
    `${file} should ignore a discount answer for a checkout that changed while it was checked`
  )
  assert.match(
    source,
    /appliedPromotion\.subtotalMinor === checkoutSubtotalMinor\) return/,
    `${file} should drop a discount worked out on a different checkout amount`
  )
  assert.match(
    source,
    /appliedPromotion\?\.subtotalMinor === checkoutSubtotalMinor &&/,
    `${file} should only show a discounted total for the current checkout amount`
  )
  // Reformed, 26 Sep 2026: the option chooser locks at the payment step and
  // the only way out was a refresh, which left the code held as "used".
  assert.match(source, /\n\s*Change option\n\s*<\/Button>/, `${file} should offer a way out of the locked payment step`)
  assert.match(
    source,
    /if \(providerCheckout\) await abandonProviderCheckout\(providerCheckout\)/,
    `${file} should close the checkout before unlocking the options`
  )
  assert.match(
    source,
    /if \(appliedPromotion\) promotionAttemptIdRef\.current = newPromotionAttemptId\(\)/,
    `${file} should take a fresh code hold after a cancelled checkout gave the old one back`
  )
  assert.match(
    source,
    /if \(promotionLinkDismissedRef\.current\) return/,
    `${file} should not put back a link code the customer removed`
  )
  assert.equal(
    (source.match(/onBusyChange=\{setPaymentFormBusy\}/g) || []).length,
    2,
    `${file} should not offer Change option while either payment form is taking a payment`
  )
}

// Leaving a checkout gives its code back, and a new checkout replaces the
// same client's unfinished ones (scripts/tests/promotion-open-checkout-holds-postgres-e2e.ts).
const operationService = readFileSync("src/lib/payments/payment-operation-service.ts", "utf8")
assert.match(
  operationService,
  /promotionRedemption\.updateMany\(\{\s*where: \{ paymentId, status: "RESERVED" \},\s*data: \{ status: "RELEASED", releasedAt: now \},/,
  "an abandoned checkout should release its discount code hold"
)
for (const route of [
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
]) {
  const source = readFileSync(route, "utf8")
  assert.ok(
    source.indexOf("await releaseClientOpenCheckoutsForPromotion(") > 0 &&
      source.indexOf("await releaseClientOpenCheckoutsForPromotion(") <
        source.indexOf("await reservePromotionForCheckout("),
    `${route} should replace the client's unfinished checkouts before holding the code`
  )
}

const promotionEditorPage = readFileSync(
  "src/app/(dashboard)/studio/marketing/promotions/page.tsx",
  "utf8"
)
assert.match(promotionEditorPage, />Edit\s*</, "existing discount codes should expose an edit action")
assert.match(promotionEditorPage, /codeIsLocked/, "editing should preserve public coupon codes")

const promotionUpdateRoute = readFileSync(
  "src/app/api/studio/promotions/[promotionId]/route.ts",
  "utf8"
)
assert.match(promotionUpdateRoute, /parsePromotionAdminFields/, "promotion PATCH should validate full edits")
assert.match(promotionUpdateRoute, /studioId/, "promotion updates must remain scoped to the owner studio")

console.log("Promotion pricing logic passed")
