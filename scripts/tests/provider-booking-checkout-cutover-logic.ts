import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

const createRoute = read("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
const bookingDataRoute = read("src/app/api/booking/[subdomain]/data/route.ts")
const operationService = read("src/lib/payments/payment-operation-service.ts")
const checkoutService = read("src/lib/payments/provider-checkout-service.ts")
const recurringCheckout = read("src/lib/payments/provider-recurring-checkout.ts")
const finalizer = read("src/lib/payments/provider-booking-finalization.ts")
const settlement = read("src/lib/booking-payment-settlement.ts")
const completeRoute = read("src/app/api/payments/checkouts/[checkoutId]/complete/route.ts")
const bookPage = read("src/app/(booking)/[subdomain]/book/page.tsx")
const embedPage = read("src/app/(booking)/[subdomain]/embed/page.tsx")

assert.match(createRoute, /locationId: classSession\.location\.id/)
assert.match(createRoute, /locationScopeKey: paymentLocationScopeKey\(classSession\.location\.id\)/)
assert.match(createRoute, /const paymentRoute = genericRouteConfigured\s*\? null\s*:\s*resolveStripePaymentRoute/)
assert.match(
  createRoute,
  /if \(bookingType === "recurring"\)[\s\S]*if \(genericRouteConfigured\)/,
  "memberships should use the configured provider-neutral route"
)
assert.match(
  createRoute,
  /const recurringSetup = autoRenew[\s\S]*savePaymentMethod: Boolean\(recurringSetup\)/,
  "auto-renew packs should request provider-neutral recurring authority"
)
assert.doesNotMatch(
  createRoute,
  /PROVIDER_BILLING_AGREEMENT_REQUIRED/,
  "web recurring checkout should create verified provider authority instead of blocking"
)
assert.match(createRoute, /createProviderRecurringConsentEvidence/)
assert.match(createRoute, /prepareProviderRecurringCheckoutCustomer/)
assert.match(recurringCheckout, /purpose: "OFF_SESSION"/)
assert.match(
  recurringCheckout,
  /renewalRoute\.providerAccountId !== route\.providerAccountId/,
  "recurring sales must preflight a same-account renewal route before creating provider state"
)
assert.match(createRoute, /savePaymentMethod: true/)
assert.match(createRoute, /paymentAttemptId/)
assert.match(createRoute, /paymentData: \{[\s\S]*bookingSettlementPlanHash/)
assert.match(
  createRoute,
  /locationAccountCurrency[\s\S]*inferLocationCurrency\(classSession\.location,[\s\S]*presentedCurrency !== requestedCurrency/,
  "checkout must preserve the currency shown for the selected location"
)
assert.match(createRoute, /PAYMENT_ROUTE_CURRENCY_MISMATCH/)
assert.doesNotMatch(
  createRoute,
  /requestedCurrency\s*=\s*configuredCurrencies\[0\]/,
  "a sole route may not reinterpret the displayed numeric price"
)
assert.doesNotMatch(
  bookingDataRoute,
  /providerCurrencyByLocationId/,
  "the provider route must not silently redefine the product display currency"
)

const reserveIndex = checkoutService.indexOf("await this.dependencies.reserve")
const providerWriteIndex = checkoutService.indexOf("execution.adapter.createCheckoutSession")
assert.ok(reserveIndex >= 0 && providerWriteIndex > reserveIndex)
assert.match(operationService, /bookingSettlementPlan: input\.paymentData\?\.bookingSettlementPlan/)
assert.match(operationService, /bookingSettlementPlanHash: input\.paymentData\?\.bookingSettlementPlanHash/)
assert.match(operationService, /promotionRedemption\.updateMany/)

assert.match(finalizer, /operation\.status !== "SUCCEEDED"/)
assert.match(finalizer, /payment\.providerAccountId !== operation\.providerAccount\.id/)
assert.match(finalizer, /operation\.providerResourceId !== payment\.providerTransactionId/)
assert.match(finalizer, /hashBookingSettlementPlan\(plan\) !== payment\.bookingSettlementPlanHash/)
assert.match(finalizer, /finalizeBookingPaymentSettlement/)
const settlementIndex = finalizer.indexOf(
  "const settlement = await finalizeBookingPaymentSettlement"
)
const recurringAuthorityIndex = finalizer.indexOf(
  "recurringAuthority = await verifyAndPersistRecurringAuthority",
  settlementIndex
)
assert.ok(
  settlementIndex >= 0 && recurringAuthorityIndex > settlementIndex,
  "a succeeded payment must settle its booking and credits before optional renewal authority"
)
assert.match(
  finalizer,
  /catch \(error\)[\s\S]*markProviderBookingRenewalActivationReview[\s\S]*AUTHORITY_UNAVAILABLE/,
  "lost or disabled recurring authority must leave the paid entitlement settled and fail future billing closed"
)
assert.match(finalizer, /status: "manual_review"[\s\S]*nextChargeAt: null/)
assert.match(finalizer, /providerBookingRenewalIdentity/)
assert.match(finalizer, /metadata\.bookingSettlementPlanHash/)
assert.match(
  settlement,
  /lockClientCreditGrantTransition[\s\S]*providerBookingRenewalIdentity[\s\S]*BLOCKED_DUPLICATE_SCOPE/,
  "concurrent renewal purchases must serialize and keep duplicate paid plans non-renewing"
)
assert.match(
  settlement,
  /hashProviderBookingMembershipRenewalTerms[\s\S]*renewalFingerprint/,
  "membership duplicate detection must use the canonical signed renewal terms"
)
assert.match(
  settlement,
  /renewal\.kind === "PACK"[\s\S]*scopeCandidates[\s\S]*candidateIdentity\.renewalFingerprint/,
  "only packs use one owner per credit scope; memberships compare exact renewal fingerprints"
)
assert.match(
  settlement,
  /!isGenericProviderSnapshot\(input\.provider\)[\s\S]*RENEWAL_PAYMENT_IDENTITY_MISSING/,
  "missing reusable authority must not roll back a provider-neutral paid booking"
)

assert.match(completeRoute, /expectedAction: "COMPLETE"/)
assert.match(completeRoute, /getProviderCheckoutRefreshService\(\)\.refresh\(checkoutId\)/)
assert.match(completeRoute, /finalizeGenericBookingCheckout\(checkoutId\)/)

for (const page of [bookPage, embedPage]) {
  assert.match(page, /continueProviderBookingCheckout/)
  assert.match(page, /checkout\.statusUrl/)
  assert.match(page, /checkout\.presentation\.url/)
  assert.match(page, /bookingPaymentAttemptIdRef/)
  assert.match(page, /currency: selectedDisplayCurrency/)
}

console.log("provider booking checkout cutover logic passed")
