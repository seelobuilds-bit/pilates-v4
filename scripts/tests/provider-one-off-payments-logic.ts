import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  checkoutRequestIsOnePaidPeriod,
  ONE_PAID_PERIOD_RECURRING_ACQUISITION,
} from "../../src/lib/payments/provider-recurring-checkout"

// A location whose processor takes one-off payments only (no renewal route,
// e.g. SumUp before saved cards are approved) sells memberships one paid
// period at a time and auto-renew packs as ordinary packs.

assert.equal(
  checkoutRequestIsOnePaidPeriod({
    context: { recurringAcquisition: ONE_PAID_PERIOD_RECURRING_ACQUISITION },
  }),
  true
)
for (const requestMetadata of [
  null,
  {},
  { context: null },
  { context: { recurringAcquisition: { version: 1, checkoutCanSavePaymentMethod: true } } },
  { context: { recurringAcquisition: { version: 2, onePaidPeriod: true } } },
  { context: { recurringAcquisition: { version: 1, onePaidPeriod: "true" } } },
  { recurringAcquisition: ONE_PAID_PERIOD_RECURRING_ACQUISITION },
]) {
  assert.equal(checkoutRequestIsOnePaidPeriod(requestMetadata), false)
}

function source(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

// Every customer checkout that can sell a membership or auto-renew pack checks
// for a renewal route and marks one-paid-period purchases.
for (const path of [
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
  "src/app/api/mobile/schedule/book/route.ts",
]) {
  const route = source(path)
  assert.match(route, /paymentRouteRenewalsConfigured\(\{/, path)
  assert.match(route, /ONE_PAID_PERIOD_RECURRING_ACQUISITION/, path)
}
const paymentIntent = source("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
assert.match(paymentIntent, /const autoRenew =\n      providerRenewsPayments &&/)
assert.match(paymentIntent, /const recurringCustomer = providerRenewsPayments \? await prepareProviderRecurringCheckoutCustomer/)

// Both finalizers close the plan at its paid period instead of asking the
// client for renewal setup or putting the plan in front of staff for review.
const bookingFinalization = source("src/lib/payments/provider-booking-finalization.ts")
assert.match(bookingFinalization, /if \(activationEligible && onePaidPeriod\) \{\n      await markProviderRecurringPurchaseOnePaidPeriod\(/)
assert.match(bookingFinalization, /\} else if \(activationEligible\) \{/)
const creditFinalization = source("src/lib/payments/provider-credit-purchase.ts")
const creditOnePeriod = creditFinalization.indexOf("if (checkoutRequestIsOnePaidPeriod(seed.requestMetadata)) {")
assert.ok(creditOnePeriod > 0)
assert.ok(creditOnePeriod < creditFinalization.indexOf("recurringAuthority = await verifyAndPersistRecurringAuthority("))

const setup = source("src/lib/payments/provider-initial-recurring-setup.ts")
const onePeriod = setup.slice(setup.indexOf("export async function markProviderRecurringPurchaseOnePaidPeriod("))
assert.match(onePeriod, /status: input\.planKind === "MEMBERSHIP" \? "ending" : "cancelled"/)
assert.match(onePeriod, /activationState: "ONE_PAID_PERIOD"/)
assert.doesNotMatch(onePeriod, /providerBillingAgreement/)

// The booking pages never ask a one-off-only processor to save a card or
// take future payments, and show the membership as paid once.
for (const path of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
]) {
  const page = source(path)
  assert.match(page, /const shouldSaveNewCard = !paidOnce && /, path)
  assert.match(page, /recurringConsent:\n\s+!paidOnce &&/, path)
  assert.match(page, /paidOnce=\{paidOnce\}/, path)
}
const data = source("src/app/api/booking/[subdomain]/data/route.ts")
assert.match(data, /purpose: \{ in: \["ON_SESSION", "SAVED_METHOD_SETUP", "OFF_SESSION"\] \}/)
assert.match(data, /renewals,/)

console.log("one-off-only provider payment logic passed")
