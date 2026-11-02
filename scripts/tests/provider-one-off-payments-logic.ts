import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  checkoutRequestIsOnePaidPeriod,
  ONE_PAID_PERIOD_RECURRING_ACQUISITION,
} from "../../src/lib/payments/provider-recurring-checkout"
import { providerCheckoutReturnNotice } from "../../src/lib/payments/provider-checkout-return-notice"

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

// The app hands one-off-only memberships to the web checkout with wording
// that matches (paid once, no renewal consent).
const mobileBook = source("src/app/api/mobile/schedule/book/route.ts")
assert.match(mobileBook, /message: oneOffOnlyProcessor\n\s+\? "Continue in secure web checkout to pay\. This membership is paid once/)

// Processor redirects (3D Secure and hosted pages) land on the account page;
// it tells the customer what happened instead of showing nothing.
assert.equal(providerCheckoutReturnNotice({ purpose: "BOOKING", status: "SUCCEEDED" })?.tone, "success")
assert.match(providerCheckoutReturnNotice({ purpose: "BOOKING", status: "FAILED" })!.message, /haven't been charged and nothing was booked/)
assert.match(providerCheckoutReturnNotice({ purpose: "CREDIT_PURCHASE", status: "PROCESSING" })!.message, /don't pay again/)
assert.match(providerCheckoutReturnNotice({ purpose: "BOOKING", status: "MANUAL_REVIEW" })!.message, /don't pay again/)
assert.equal(providerCheckoutReturnNotice({ purpose: "VAULT_PLAN_ACCESS", status: "FAILED" }), null)
assert.equal(providerCheckoutReturnNotice({ purpose: "BOOKING", status: null }), null)
assert.equal(providerCheckoutReturnNotice({ purpose: null, status: "SUCCEEDED" }), null)
assert.equal(providerCheckoutReturnNotice({ purpose: "BOOKING", status: "SOMETHING_ELSE" }), null)
const account = source("src/app/(booking)/[subdomain]/account/page.tsx")
assert.match(account, /providerCheckoutReturnNotice\(\{\n\s+purpose: searchParams\.get\("provider_checkout_purpose"\),\n\s+status: searchParams\.get\("provider_checkout_status"\),/)

// A credit or gift purchase confirmation can be asked for again after a
// remount, so the "Credits Added" / "Gift Sent" screen always appears.
for (const path of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
]) {
  assert.match(source(path), /if \(!settled\) providerCreditReturnHandledRef\.current = null/, path)
}

console.log("one-off-only provider payment logic passed")
