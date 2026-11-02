import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { requireSecureMobileCheckoutUrl } from "../../mobile/src/lib/secure-checkout-url"
import { resolveProviderAwareMobileCheckoutPresentation } from "../../src/lib/payments/mobile-checkout-presentation"
import {
  mobileBookingOperationKeyBase,
  nextCreditPurchaseAttemptId,
  planCustomerPaymentAttempt,
} from "../../src/lib/payments/payment-attempt-keys"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

const bookRoute = read("src/app/api/mobile/schedule/book/route.ts")
const completionRoute = read(
  "src/app/api/mobile/schedule/confirm-provider-checkout/route.ts"
)
const legacyConfirmation = read(
  "src/app/api/mobile/schedule/confirm-payment/route.ts"
)
const creditPurchaseRoute = read(
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts"
)
const paymentsRoute = read("src/app/api/mobile/payments/route.ts")
const paymentDetail = read("src/app/api/mobile/payments/[paymentId]/route.ts")
const mobileCheckout = read("mobile/src/lib/provider-checkout.ts")
const schedule = read("mobile/app/(app)/schedule.tsx")
const scheduleDetail = read("mobile/app/(app)/schedule/[sessionId].tsx")
const paymentScreen = read("mobile/app/(app)/payments.tsx")
const nativeCheckout = read(
  "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/MobileProviderCheckout.swift"
)
const nativeClient = read(
  "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeFeatureClient.swift"
)
const nativeStore = read(
  "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveScreenStores.swift"
)
const nativeScreen = read(
  "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift"
)
const appContainedCheckout = read(
  "src/app/payments/checkouts/[checkoutId]/page.tsx"
)
const nativePackage = read("ios-swift/CurrentNativeFoundation/Package.swift")
const webBooking = read("src/app/(booking)/[subdomain]/book/page.tsx")

assert.match(bookRoute, /locationScopeKey: paymentLocationScopeKey\(classSession\.locationId\)/)
assert.match(bookRoute, /purpose: "ON_SESSION"/)
assert.match(
  bookRoute,
  /configuredGenericRoutes\.length > 0 && !emergencyBackupRequested/
)
assert.match(
  bookRoute,
  /availableGenericRoutes\.length > 0 && !emergencyBackupRequested/
)
assert.match(bookRoute, /const availableGenericRoutes = listAvailablePaymentRoutes/)
assert.match(bookRoute, /resolveProviderAwareMobileCheckoutPresentation/)
assert.match(bookRoute, /resolveStrictPaymentRoute/)
assert.match(bookRoute, /genericRouteConfigured[\s\S]*createMobileProviderCheckout/)
assert.match(bookRoute, /prepareProviderRecurringCheckoutCustomer/)
assert.match(bookRoute, /const presentationPreference = checkoutPresentation/)
assert.match(bookRoute, /body\?\.checkoutPresentation === "EMBEDDED_WEB"/)
assert.match(bookRoute, /createProviderRecurringConsentEvidence/)
assert.match(bookRoute, /createProviderCustomerSavedMethodConsentEvidence/)
assert.match(bookRoute, /providerCustomerSavedMethodTermsHash/)
assert.match(bookRoute, /providerRecurringConsentTermsHash/)
assert.match(bookRoute, /recurringPaymentRequested && savePaymentMethod/)
assert.match(bookRoute, /presentPaymentSheet \|\| selection\.bookingType === "intro"/)
assert.match(bookRoute, /buildBookingSettlementPlan/)
assert.match(bookRoute, /bookingSettlementPlanHash/)
assert.match(bookRoute, /getProviderCheckoutService\(\)\.start/)
assert.match(
  bookRoute,
  /requireProviderCheckout &&[\s\S]*!genericRouteConfigured &&[\s\S]*!emergencyBackupRequested/
)
assert.match(bookRoute, /providerLayerConfigured && !genericRouteConfigured/)
assert.match(bookRoute, /No backup merchant account was used/)
assert.match(bookRoute, /PROVIDER_PAYMENT_ROUTE_CHANGED/)
assert.match(bookRoute, /idempotencyKey: `mobile-payment-sheet:\$\{payment\.id\}`/)
assert.match(bookRoute, /idempotencyKey: `mobile-subscription-sheet:\$\{payment\.id\}`/)
assert.match(bookRoute, /PaymentIntent creation outcome is unknown; do not create another payment/)
assert.match(bookRoute, /membership PaymentIntent outcome is unknown; do not create another payment/)
assert.match(bookRoute, /requiresWebCheckout: true/)
assert.match(bookRoute, /recurringConsent", "required"/)
assert.ok(
  bookRoute.indexOf('requiresWebCheckout: true') <
    bookRoute.indexOf('requireProviderCheckout &&'),
  "legacy clients without native recurring consent must hand off before any provider or legacy payment write"
)

const paymentSheetStart = bookRoute.indexOf("async function createMobilePaymentSheet")
const subscriptionSheetStart = bookRoute.indexOf(
  "async function createMobileSubscriptionPaymentSheet"
)
const savedCardStart = bookRoute.indexOf("async function tryBookPaidClassWithSavedCard")
assert.ok(paymentSheetStart >= 0)
assert.ok(subscriptionSheetStart > paymentSheetStart)
assert.ok(savedCardStart > subscriptionSheetStart)
for (const legacySheet of [
  bookRoute.slice(paymentSheetStart, subscriptionSheetStart),
  bookRoute.slice(subscriptionSheetStart, savedCardStart),
]) {
  assert.ok(
    legacySheet.indexOf("db.payment.create") <
      legacySheet.indexOf("stripe.paymentIntents.create"),
    "legacy PaymentSheet must reserve a local payment before creating provider money state"
  )
}

assert.match(completionRoute, /payment:[\s\S]*clientId/)
assert.match(completionRoute, /providerAccount:[\s\S]*studioId: auth\.studio\.id/)
assert.match(completionRoute, /requestMetadata\?\.purpose !== "BOOKING"/)
assert.match(completionRoute, /getProviderCheckoutRefreshService\(\)\.refresh\(checkoutId\)/)
assert.match(completionRoute, /finalizeGenericBookingCheckout\(checkoutId\)/)
assert.match(completionRoute, /settlement\.kind !== "BOOKED"/)
assert.match(completionRoute, /identifiedPaymentId = operation\.paymentId/)
assert.match(
  completionRoute,
  /state\.paymentId !== operation\.paymentId[\s\S]*success: false,[\s\S]*status: "MANUAL_REVIEW",[\s\S]*paymentId: operation\.paymentId/
)
assert.match(
  completionRoute,
  /settlement\.kind !== "BOOKED"[\s\S]*success: false,[\s\S]*status: "MANUAL_REVIEW",[\s\S]*paymentId: state\.paymentId/
)
assert.match(
  completionRoute,
  /if \(identifiedPaymentId\)[\s\S]*status: "MANUAL_REVIEW"[\s\S]*paymentId: identifiedPaymentId/
)
for (const marker of [
  "state.paymentId !== operation.paymentId",
  'settlement.kind !== "BOOKED"',
]) {
  const branch = completionRoute.slice(
    completionRoute.indexOf(marker),
    completionRoute.indexOf(marker) + 700
  )
  assert.doesNotMatch(
    branch,
    /status:\s*409/,
    `${marker} must return a typed 2xx completion so mobile clients can preserve no-retry state`
  )
}

assert.match(legacyConfirmation, /PROVIDER_CHECKOUT_CONFIRMATION_REQUIRED/)
assert.match(legacyConfirmation, /payment\.providerAccountId/)
assert.match(legacyConfirmation, /payment\.providerTransactionId/)

assert.match(paymentsRoute, /route\.purpose === "CARD_PRESENT"/)
assert.match(paymentsRoute, /available\.has\("TERMINAL"\)/)
assert.match(paymentsRoute, /CARD_PRESENT_PRESENTATION_UNAVAILABLE/)
assert.match(paymentsRoute, /requiredPurpose: "OFF_SESSION"/)
assert.match(paymentsRoute, /chargeProviderSavedPaymentMethod/)
assert.match(paymentsRoute, /mobile-manual-charge:/)
assert.match(paymentsRoute, /PROVIDER_MANUAL_CHARGE_\$\{charged\.status\}/)
assert.doesNotMatch(paymentsRoute, /mobileTapToPayReference: `tap_/)
assert.match(paymentsRoute, /providerTransactionId: payment\.providerTransactionId/)
assert.match(paymentDetail, /providerSessionId: payment\.providerSessionId/)
assert.match(paymentDetail, /providerChargeId: payment\.providerChargeId/)

assert.match(mobileCheckout, /WebBrowser\.openBrowserAsync/)
assert.match(mobileCheckout, /SecureStore\.getItemAsync/)
assert.match(mobileCheckout, /SecureStore\.setItemAsync/)
assert.match(mobileCheckout, /completeProviderBookingCheckout/)
assert.match(mobileCheckout, /latest\.status === "MANUAL_REVIEW"/)
assert.match(mobileCheckout, /requireSecureMobileCheckoutUrl\(checkout\.presentation\.url\)/)
assert.equal(
  requireSecureMobileCheckoutUrl("https://pay.example.test/session").toString(),
  "https://pay.example.test/session"
)
for (const unsafeCheckoutUrl of [
  "http://pay.example.test/session",
  "https://user:secret@pay.example.test/session",
  "https:///",
  "not a URL",
  "",
]) {
  assert.throws(() => requireSecureMobileCheckoutUrl(unsafeCheckoutUrl))
}
const mobileCheckoutCompletion = mobileCheckout.slice(
  mobileCheckout.indexOf("export async function completeMobileBookingCheckout")
)
assert.ok(
  mobileCheckoutCompletion.indexOf('checkout.status === "MANUAL_REVIEW"') <
    mobileCheckoutCompletion.indexOf('checkout.status === "REQUIRES_ACTION"'),
  "manual review must stop without clearing the stable payment attempt"
)
assert.doesNotMatch(
  mobileCheckoutCompletion.slice(
    mobileCheckoutCompletion.indexOf('checkout.status === "MANUAL_REVIEW"'),
    mobileCheckoutCompletion.indexOf('checkout.status === "REQUIRES_ACTION"')
  ),
  /clearMobileBookingPaymentAttemptId/,
  "manual review must retain the stable payment attempt"
)
assert.match(
  mobileCheckout,
  /input\.response\.checkout\?\.status === "FAILED" \|\|[\s\S]*input\.response\.checkout\?\.status === "CANCELED"[\s\S]*clearMobileBookingPaymentAttemptId/
)
assert.match(
  mobileCheckout,
  /latest\.status === "FAILED"[\s\S]*clearMobileBookingPaymentAttemptId/
)
for (const surface of [schedule, scheduleDetail]) {
  assert.match(surface, /canCheckoutInApp/)
  assert.match(surface, /completeMobileBookingCheckout/)
  assert.match(surface, /requireProviderCheckout/)
  assert.match(surface, /result\.requiresWebCheckout/)
  assert.match(surface, /requireSecureMobileWebCheckoutUrl/)
  assert.match(surface, /The booking was not completed/)
}
assert.match(nativeCheckout, /MobileProviderCheckoutEnvelope/)
assert.match(nativeCheckout, /validatedHostedURLForBooking/)
assert.match(nativeCheckout, /validatedInAppURLForBooking/)
assert.match(nativeCheckout, /page\.originMatches\(status\)/)
assert.match(nativeCheckout, /nativeStripePaymentSheet/)
assert.match(nativeCheckout, /presentation\.kind == "NATIVE_STRIPE"/)
assert.match(nativeCheckout, /url\.scheme\?\.lowercased\(\) == "https"/)
assert.match(nativeCheckout, /current\.native\.booking-payment-attempt\.v1/)
assert.match(nativeClient, /paymentAttemptId: String/)
assert.match(nativeClient, /requireProviderCheckout: Bool/)
assert.match(nativeClient, /customerSavedMethodConsent/)
assert.match(nativeClient, /recurringConsent/)
assert.match(
  nativeClient,
  /checkoutPresentation: "EMBEDDED_WEB",[\s\S]*nativeReturnUrl: nativeReturnUrl/
)
assert.match(nativeClient, /confirm-provider-checkout/)
assert.match(nativeStore, /attemptStore\.attemptID\(for: classSessionId\)/)
assert.match(nativeStore, /case "MANUAL_REVIEW"/)
assert.match(nativeStore, /Do not pay again/)
assert.match(nativeStore, /pendingWebCheckoutURL/)
assert.match(nativeScreen, /WKWebView/)
assert.doesNotMatch(nativeScreen, /SFSafariViewController/)
assert.match(nativeScreen, /pendingProviderCheckout/)
assert.match(nativeScreen, /customerSessionClientSecret/)
assert.match(nativeScreen, /Card saved for faster checkout/)
assert.doesNotMatch(nativeScreen, /Toggle\("Save this card/)
assert.match(nativePackage, /CURRENT_NATIVE_DISABLE_STRIPE/)
assert.match(nativePackage, /condition: \.when\(platforms: \[\.iOS\]\)/)
assert.match(appContainedCheckout, /expectedAction: "PRESENT"/)
assert.match(appContainedCheckout, /presentation\?\.kind !== "EMBEDDED_WEB"/)
assert.match(webBooking, /mobileBookingTypeFromUrl/)
assert.doesNotMatch(webBooking, /setRecurringConsentAccepted/)
assert.match(paymentScreen, /chargeAttemptIdRef/)
assert.match(paymentScreen, /PROVIDER_MANUAL_CHARGE_TERMINAL_FAILED/)
assert.match(creditPurchaseRoute, /resolveProviderAwareMobileCheckoutPresentation/)
assert.match(creditPurchaseRoute, /availableProviderRoutes/)
assert.match(
  creditPurchaseRoute,
  /PROVIDER_PAYMENT_ROUTE_UNAVAILABLE[\s\S]*No legacy payment account was used|No legacy payment account was used[\s\S]*PROVIDER_PAYMENT_ROUTE_UNAVAILABLE/
)

assert.equal(
  resolveProviderAwareMobileCheckoutPresentation({
    requested: "EMBEDDED_WEB",
    provider: "STRIPE",
    nativeReturnUrl: "reformedpilates://stripe-redirect",
  }),
  "NATIVE_SDK",
  "Stripe should use its fully native Payment Sheet in a native app"
)
assert.equal(
  resolveProviderAwareMobileCheckoutPresentation({
    requested: "EMBEDDED_WEB",
    provider: "MOLLIE",
    nativeReturnUrl: "reformedpilates://stripe-redirect",
  }),
  "EMBEDDED_WEB",
  "non-Stripe processors should retain their secure in-app embedded fields"
)
assert.equal(
  resolveProviderAwareMobileCheckoutPresentation({
    requested: "HOSTED_REDIRECT",
    provider: "STRIPE",
    nativeReturnUrl: "reformedpilates://stripe-redirect",
  }),
  "HOSTED_REDIRECT",
  "an explicitly hosted web checkout must remain hosted"
)
assert.equal(
  resolveProviderAwareMobileCheckoutPresentation({
    requested: "NATIVE_SDK",
    provider: "STRIPE",
    nativeReturnUrl: null,
  }),
  "EMBEDDED_WEB",
  "native Stripe checkout must fail over to secure embedded fields without a return URL"
)

const attemptBase = mobileBookingOperationKeyBase({
  studioId: "studio_1",
  clientId: "client_1",
  paymentAttemptId: "mobile_attempt_1",
})
assert.equal(attemptBase, "mobile-booking:studio_1:client_1:mobile_attempt_1")
const sameRequest = "a".repeat(64)
const otherRequest = "b".repeat(64)
const attempt = (
  operationKey: string,
  status: string,
  requestFingerprint = sameRequest
) => ({ id: `op_${operationKey}`, operationKey, status, requestFingerprint })
const planAttempt = (existing: ReturnType<typeof attempt>[], requestFingerprint = sameRequest) =>
  planCustomerPaymentAttempt({ baseKey: attemptBase, requestFingerprint, existing })

assert.deepEqual(
  planAttempt([]),
  { operationKey: attemptBase, replaceOperationId: null },
  "a first tap uses the attempt id unchanged"
)
for (const status of ["RESERVED", "IN_PROGRESS", "REQUIRES_ACTION", "OUTCOME_UNKNOWN", "SUCCEEDED"]) {
  assert.deepEqual(
    planAttempt([attempt(attemptBase, status)]),
    { operationKey: attemptBase, replaceOperationId: null },
    `a repeated ${status} request must replay, never open a second checkout`
  )
}
for (const status of ["CANCELED", "TERMINAL_FAILED"]) {
  for (const request of [sameRequest, otherRequest]) {
    assert.deepEqual(
      planAttempt([attempt(attemptBase, status)], request),
      { operationKey: `${attemptBase}:retry-2`, replaceOperationId: null },
      `an expired or failed (${status}) checkout must not block the next tap`
    )
  }
}
assert.deepEqual(
  planAttempt([attempt(attemptBase, "REQUIRES_ACTION")], otherRequest),
  { operationKey: `${attemptBase}:retry-2`, replaceOperationId: `op_${attemptBase}` },
  "an unpaid checkout for a different choice is set aside for a fresh one"
)
for (const status of ["IN_PROGRESS", "OUTCOME_UNKNOWN", "SUCCEEDED", "RETRYABLE_FAILED", "RESERVED"]) {
  assert.deepEqual(
    planAttempt([attempt(attemptBase, status)], otherRequest),
    { operationKey: attemptBase, replaceOperationId: null },
    `a ${status} payment is never set aside, so it cannot be paid twice`
  )
}
assert.deepEqual(
  planAttempt([
    attempt(attemptBase, "CANCELED"),
    attempt(`${attemptBase}:retry-2`, "REQUIRES_ACTION"),
  ]),
  { operationKey: `${attemptBase}:retry-2`, replaceOperationId: null },
  "a retry that is still open replays instead of opening a third checkout"
)
assert.deepEqual(
  planAttempt([
    attempt(`${attemptBase}:retry-2`, "CANCELED"),
    attempt(attemptBase, "CANCELED"),
    attempt(`${attemptBase}:retry-x`, "REQUIRES_ACTION"),
    attempt(`${attemptBase}5:retry-9`, "REQUIRES_ACTION"),
  ]),
  { operationKey: `${attemptBase}:retry-3`, replaceOperationId: null },
  "only this attempt's own numbered retries count"
)

assert.equal(nextCreditPurchaseAttemptId("mobile_ABC123DEF456"), "mobile_ABC123DEF456_r2")
assert.equal(nextCreditPurchaseAttemptId("mobile_ABC123DEF456_r2"), "mobile_ABC123DEF456_r3")
assert.equal(nextCreditPurchaseAttemptId("x".repeat(100)).length, 100)
assert.match(nextCreditPurchaseAttemptId("x".repeat(100)), /_r2$/)
assert.equal(nextCreditPurchaseAttemptId(`${"x".repeat(97)}_r9`), `${"x".repeat(96)}_r10`)

assert.match(bookRoute, /resolveCustomerPaymentAttemptKey\(/)
assert.match(bookRoute, /replaceOpenCheckout: true/)
assert.doesNotMatch(bookRoute, /operationKey: `mobile-booking:/)
assert.match(bookRoute, /still being confirmed/)
assert.match(creditPurchaseRoute, /nextCreditPurchaseAttemptId\(attemptId\)/)
assert.match(creditPurchaseRoute, /!specialOfferRedemptionId/)
const webBookingRoute = read("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
const vaultCheckoutRoute = read("src/app/api/booking/[subdomain]/vault/checkout/route.ts")
for (const [name, source] of [["website booking", webBookingRoute], ["Vault", vaultCheckoutRoute]] as const) {
  assert.doesNotMatch(source, /operationKey: `/, `${name} checkouts must go through the attempt resolver`)
  assert.doesNotMatch(source, /replaceOpenCheckout/, `${name} carries discount holds, so it must not close open checkouts`)
}

console.log("mobile provider checkout cutover logic passed")
