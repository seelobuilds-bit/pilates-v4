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
const legacyConfirmRoute = read("src/app/api/booking/[subdomain]/confirm-payment/route.ts")
const legacySavedCardRoute = read("src/app/api/booking/[subdomain]/charge-saved-card/route.ts")
const legacyHostedCheckoutRoute = read("src/app/api/booking/[subdomain]/checkout/route.ts")
const legacyStripeWebhook = read("src/app/api/webhooks/stripe/route.ts")
const bookPage = read("src/app/(booking)/[subdomain]/book/page.tsx")
const embedPage = read("src/app/(booking)/[subdomain]/embed/page.tsx")
const customerSavedMethodConsentComponent = read(
  "src/components/payments/customer-saved-method-consent.tsx"
)
const customerSavedMethod = read("src/lib/payments/provider-customer-saved-method.ts")
const customerSavedMethodDatabase = read("src/lib/payments/provider-customer-saved-method-database.ts")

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
  /const recurringSetup = autoRenew[\s\S]*checkoutCanSavePaymentMethod === true/,
  "auto-renew packs should request provider-neutral recurring authority"
)
assert.doesNotMatch(
  createRoute,
  /PROVIDER_BILLING_AGREEMENT_REQUIRED/,
  "web recurring checkout should create verified provider authority instead of blocking"
)
assert.match(createRoute, /createProviderRecurringConsentEvidence/)
assert.match(createRoute, /prepareProviderRecurringCheckoutCustomer/)
assert.match(createRoute, /prepareProviderCustomerSavedMethodCheckout/)
assert.match(
  createRoute,
  /customerSavedMethodConsentRequested && !decoded/,
  "saving a card from public booking must require an authenticated client"
)
assert.match(
  createRoute,
  /customerSavedMethodConsentRequested &&[\s\S]*autoRenew[\s\S]*separate recurring-payment authorisation/,
  "one-off save consent must not be confused with auto-renew authority"
)
assert.match(
  createRoute,
  /purchaseKind: "booking"[\s\S]*bookingType,/,
  "one-off save consent should cover eligible single-class and pack bookings"
)
assert.match(createRoute, /savePaymentMethodFor:[\s\S]*"CUSTOMER"/)
assert.match(createRoute, /customerSavedPaymentMethods:/)
assert.match(
  createRoute,
  /error instanceof ProviderExecutionResolutionError[\s\S]*needs to be revalidated[\s\S]*status: 409/,
  "a stale embedded-checkout capability must return an actionable customer-safe error"
)
assert.match(recurringCheckout, /purpose: "OFF_SESSION"/)
assert.match(recurringCheckout, /purpose: "SAVED_METHOD_SETUP"/)
assert.match(
  recurringCheckout,
  /renewalRoute\.providerAccountId !== route\.providerAccountId/,
  "recurring sales must preflight a same-account renewal route before creating provider state"
)
assert.match(
  recurringCheckout,
  /!checkoutCanSavePaymentMethod[\s\S]*paymentProviderAdapterSupportsSavedMethodSetup/,
  "providers without checkout-time vaulting must use the verified separate setup flow"
)
assert.match(
  recurringCheckout,
  /presentationPreference !== "HOSTED_REDIRECT"[\s\S]*embeddedCheckoutCanSavePaymentMethod/,
  "recurring setup must judge embedded web and native card fields rather than the provider's hosted checkout"
)
assert.match(createRoute, /checkoutCanSavePaymentMethod/)
assert.match(createRoute, /paymentAttemptId/)
assert.match(createRoute, /paymentData: \{[\s\S]*bookingSettlementPlanHash/)
assert.match(
  createRoute,
  /locationAccountCurrency[\s\S]*inferLocationCurrency\(classSession\.location,[\s\S]*presentedCurrency !== requestedCurrency/,
  "checkout must preserve the currency shown for the selected location"
)
assert.match(createRoute, /PAYMENT_ROUTE_CURRENCY_MISMATCH/)
assert.match(
  createRoute,
  /!genericRouteConfigured &&[\s\S]*!emergencyBackupRequested &&[\s\S]*!legacyStudioStripeInfrastructureEnabled\(\)/,
  "an environment that retires legacy Stripe must fail closed when a location route is missing"
)
assert.match(
  createRoute,
  /configuredGenericRoutes\.length > 0 && !emergencyBackupRequested/,
  "the HQ emergency rail must override a configured provider route for new booking attempts"
)
assert.match(
  bookingDataRoute,
  /emergencyBackupRequested[\s\S]*\? isBackupStripeEnabledForStudio\(studio\)/,
  "public checkout readiness must advertise only a charge-ready emergency route while HQ has selected it"
)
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
assert.match(finalizer, /verifyAndPersistCustomerSavedMethod/)
assert.match(
  finalizer,
  /Payment succeeded but the customer-present saved method was not recorded/,
  "a vaulting problem must not reverse or duplicate a successful class purchase"
)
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
  /catch \(error\)[\s\S]*markProviderInitialRecurringSetupRequired[\s\S]*AUTHORITY_UNAVAILABLE/,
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
  /loadRecurringScope\(tx,[\s\S]*renewal\.kind === "PACK"[\s\S]*candidateIdentity\.renewalFingerprint/,
  "only packs use one owner per credit scope; memberships compare exact renewal fingerprints"
)
assert.match(
  settlement,
  /ownsScope = scope\.blockers\.length === 0[\s\S]*stopReplacedRecurringPlan\(tx,/,
  "a new purchase renews unless an older plan still renews, and switches off the stopped ones it replaces"
)
assert.match(
  settlement,
  /!isGenericProviderSnapshot\(input\.provider\)[\s\S]*RENEWAL_PAYMENT_IDENTITY_MISSING/,
  "missing reusable authority must not roll back a provider-neutral paid booking"
)

assert.match(completeRoute, /expectedAction: "COMPLETE"/)
assert.match(completeRoute, /confirmCustomerInitiatedSavedPayment/)
assert.match(
  completeRoute,
  /Number\(Boolean\(providerConfirmationToken\)\)[\s\S]*Number\(Boolean\(savedPaymentMethodId\)\)[\s\S]*Number\(recoverSavedPayment\)[\s\S]*>\s*1/,
  "new-card confirmation, saved-card confirmation, and read-only recovery must be mutually exclusive"
)
assert.match(completeRoute, /Choose one payment confirmation action/)
assert.match(
  completeRoute,
  /getProviderCheckoutRefreshService\(\)\.refresh\(checkoutId, \{[\s\S]*completeApprovedPayment: true/
)
assert.match(completeRoute, /finalizeGenericBookingCheckout\(checkoutId\)/)
assert.match(
  legacyConfirmRoute,
  /payment\.provider[\s\S]*payment\.providerAccountId[\s\S]*payment\.providerTransactionId[\s\S]*PROVIDER_CHECKOUT_CONFIRMATION_REQUIRED/,
  "provider-neutral Stripe compatibility ids must not enter legacy browser confirmation"
)
assert.match(
  legacySavedCardRoute,
  /payment\.provider[\s\S]*payment\.providerAccountId[\s\S]*payment\.providerTransactionId[\s\S]*PROVIDER_SAVED_METHOD_CHARGE_REQUIRED/,
  "provider-neutral Stripe compatibility ids must not enter the legacy saved-card charge path"
)
assert.match(
  legacyHostedCheckoutRoute,
  /paymentRoute\.findFirst[\s\S]*locationScopeKey: paymentLocationScopeKey\(classSession\.location\.id\)[\s\S]*PROVIDER_CHECKOUT_REQUIRED/,
  "a direct call to the legacy Stripe Checkout endpoint must not bypass a provider-neutral location route"
)
assert.match(
  legacyStripeWebhook,
  /isProviderNeutralPaymentRecord\(paymentByProviderId\)[\s\S]*ignored provider-neutral PaymentIntent/,
  "the legacy Stripe webhook must not settle a provider-neutral Stripe payment from compatibility ids"
)
assert.match(
  legacyStripeWebhook,
  /isProviderNeutralPaymentRecord\(payment\)[\s\S]*ignored provider-neutral failed PaymentIntent/,
  "the legacy Stripe webhook must not fail a provider-neutral Stripe payment from compatibility ids"
)

for (const page of [bookPage, embedPage]) {
  assert.match(page, /continueProviderBookingCheckout/)
  assert.match(page, /checkout\.statusUrl/)
  assert.match(page, /checkout\.presentation\.url/)
  assert.match(page, /bookingPaymentAttemptIdRef/)
  assert.match(page, /currency: selectedDisplayCurrency/)
  assert.match(page, /CustomerSavedMethodConsent/)
  assert.match(page, /customerSavedMethodCheckoutAvailable/)
}
assert.match(
  customerSavedMethodConsentComponent,
  /PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT/,
  "the shared opt-out control must display the saved-method consent terms"
)
for (const page of [bookPage, embedPage]) {
  assert.match(
    page,
    /paymentIntentRequestVersionRef[\s\S]*requestIsCurrent[\s\S]*if \(!requestIsCurrent\(\)\) \{[\s\S]*abandonProviderCheckout/,
    "booking surfaces must ignore a late payment response after the selected product changes"
  )
  assert.match(
    page,
    /fieldset disabled=\{paymentConfigurationLocked\}[\s\S]*disabled=\{changingCheckoutOption \|\| paymentFormBusy\}[\s\S]*handleChangeCheckoutOption/,
    "booking surfaces must lock plan and amount controls while preparing or presenting payment"
  )
}

assert.match(
  customerSavedMethod,
  /localMethods\.length[\s\S]*listPaymentMethods/,
  "first purchases should not add an unnecessary provider list call"
)
assert.match(
  customerSavedMethod,
  /customerInitiatedReusable === true/,
  "only provider-verified customer-present methods may be displayed"
)
assert.match(
  customerSavedMethodDatabase,
  /providerAccountId: input\.providerAccountId[\s\S]*locationId: input\.locationId/,
  "saved-card reuse must stay pinned to the exact account and location"
)
assert.match(
  customerSavedMethodDatabase,
  /collectionMethod: "CARD_ON_FILE"/,
  "saved-card payments must be labelled accurately for reporting"
)

console.log("provider booking checkout cutover logic passed")
