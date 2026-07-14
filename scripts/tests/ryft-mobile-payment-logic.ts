import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildRyftCreatePaymentOperationReservation,
  buildRyftInitialRecurringDetail,
} from "../../src/lib/ryft-payment-safety"

assert.deepEqual(
  buildRyftInitialRecurringDetail({
    intervalStart: new Date("2026-07-01T00:00:00.000Z"),
    intervalEnd: new Date("2026-07-31T00:00:00.000Z"),
  }),
  {
    amountVariance: "Fixed",
    numberOfDaysBetweenPayments: 30,
    currentPaymentNumber: 1,
  }
)

const recurringReservation = {
  paymentId: "payment_mobile_1",
  studioId: "studio_1",
  clientId: "client_1",
  accountScopeId: "ac_mobile_1",
  amountMinor: 2_500,
  currency: "gbp",
  paymentType: "Recurring" as const,
  rebillingDetail: {
    amountVariance: "Fixed" as const,
    numberOfDaysBetweenPayments: 30,
  },
  checkoutContext: {
    kind: "mobile_booking",
    classSessionId: "class_1",
    bookingType: "recurring",
    storedCredentialUsage: "RECURRING" as const,
    consentSource: "mobile_native_payment_checkout",
    requiresStoredCredential: true,
  },
}

const first = buildRyftCreatePaymentOperationReservation(recurringReservation)
const replay = buildRyftCreatePaymentOperationReservation({
  ...recurringReservation,
  rebillingDetail: {
    numberOfDaysBetweenPayments: 30,
    amountVariance: "Fixed",
  },
})
assert.equal(
  first.requestFingerprint,
  replay.requestFingerprint,
  "an equivalent recurring mobile retry must reuse the exact create operation"
)
assert.notEqual(
  first.requestFingerprint,
  buildRyftCreatePaymentOperationReservation({
    ...recurringReservation,
    rebillingDetail: {
      amountVariance: "Fixed",
      numberOfDaysBetweenPayments: 7,
    },
  }).requestFingerprint,
  "changing the recurring cadence must conflict instead of replaying a session"
)

const root = process.cwd()
const source = (path: string) => readFileSync(join(root, path), "utf8")
const book = source("src/app/api/mobile/schedule/book/route.ts")
const confirm = source("src/app/api/mobile/schedule/confirm-payment/route.ts")
const payments = source("src/app/api/mobile/payments/route.ts")
const paymentService = source("src/lib/ryft-payment-service.ts")
const nativeClient = source(
  "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeFeatureClient.swift"
)

assert.match(book, /resolvePaymentProviderForStudio\(studio\)/)
assert.match(book, /resolveRyftPaymentRoute\([\s\S]*locationId: classSession\.locationId/)
assert.match(book, /kind: "mobile_booking"/)
assert.match(book, /storedCredentialUsage = recurringOffer[\s\S]*"RECURRING"[\s\S]*"UNSCHEDULED"/)
assert.match(
  book,
  /context\.storedCredentialUsage === "RECURRING"[\s\S]*"Recurring"[\s\S]*context\.storedCredentialUsage === "UNSCHEDULED"[\s\S]*"Unscheduled"[\s\S]*"Standard"/
)
assert.match(book, /rebillingDetail: ryftRebillingDetail/)
assert.match(book, /buildRyftInitialRecurringDetail\(/)
assert.match(book, /provider: "RYFT" as const,[\s\S]*clientSecret:[\s\S]*paymentSessionId:[\s\S]*accountId:/)
assert.match(book, /RYFT_APPLE_PAY_MERCHANT_IDENTIFIER/)
assert.match(book, /requiresStoredCredential: result\.paymentType !== "Standard"/)
assert.match(book, /result\.paymentType === "Standard" \? applePayMerchantIdentifier : undefined/)
assert.match(
  book,
  /tx\.paymentOperation\.create\([\s\S]*buildRyftStoredPaymentOperationReservation\(chargeInput\)[\s\S]*chargeRyftStoredPaymentMethod\(reservation\.chargeInput\)/,
  "saved-card booking, payment and exact Ryft operation must be reserved before the provider charge"
)
assert.match(book, /currentPayment\?\.status === "PROCESSING"[\s\S]*doNotRetry: true/)

assert.match(confirm, /const provider = payment\.provider/)
assert.doesNotMatch(
  confirm,
  /resolveRyftPayment(?:Account)?Route\(/,
  "confirmation must not re-resolve current routing for an in-flight payment"
)
assert.match(confirm, /requestedProvider && requestedProvider !== provider/)
assert.doesNotMatch(confirm, /const currentProvider = resolvePaymentProviderForStudio/)
assert.match(confirm, /confirmRyftCheckoutPayment\([\s\S]*expectedContextKind: "mobile_booking"/)
assert.match(
  confirm,
  /const pinnedAccountScopeId = payment\.providerAccountScopeId[\s\S]*accountScopeId = pinnedAccountScopeId/,
  "an in-flight mobile confirmation must keep the account selected when its Payment Session was created"
)
assert.match(
  confirm,
  /contextText\(localContext\.studioId\) !== studio\.id[\s\S]*contextText\(localContext\.clientId\) !== clientId/,
  "the pinned local checkout context must still belong to the authenticated studio and client"
)
assert.match(
  confirm,
  /confirmed\.payment\.providerAccountScopeId !== pinnedAccountScopeId[\s\S]*normalizeCurrencyCode\(confirmed\.payment\.currency\) !== pinnedCurrency[\s\S]*contextText\(confirmed\.context\.locationId\) !== locationId/,
  "provider confirmation must preserve the account, currency and location pinned on the Payment"
)
assert.match(confirm, /receivedAmountMinor !== Math\.trunc\(payment\.amount\)/)
assert.match(confirm, /providerPaymentSessionId: providerPaymentId/)
assert.match(confirm, /providerAccountScopeId: accountScopeId/)
assert.match(confirm, /initialProviderPaymentId: providerPaymentId/)
assert.match(confirm, /reservePaymentRefundAttempt\(tx,/)
assert.match(confirm, /executeReservedPaymentRefund\(decision\.refundAttemptId\)/)

assert.match(payments, /resolvePaymentProviderForStudio\(studioRecord\)/)
assert.match(payments, /if \(paymentProvider === "RYFT"\)/)
assert.match(
  payments,
  /resolveRyftPaymentAccountRoute\([\s\S]*locationId: input\.locationId/,
  "mobile off-session manual charges should not require Ryft browser SDK configuration"
)
assert.match(payments, /Ryft Tap to Pay is not configured/)
assert.match(payments, /validateManualChargeRequestId\(input\.requestId\)/)
assert.match(payments, /buildProviderManualChargePaymentId\([\s\S]*purpose: "mobile-manual-charge"/)
assert.match(payments, /usage: "UNSCHEDULED" as const/)
assert.match(payments, /tx\.paymentOperation\.create\(\{ data: operationReservation \}\)/)
assert.match(payments, /chargeRyftStoredPaymentMethod\(chargeInput\)/)
assert.match(payments, /doNotRetry: true/)
assert.ok(
  payments.indexOf('if (paymentProvider === "RYFT")') <
    payments.lastIndexOf("resolveStripePaymentRoute(studioRecord"),
  "a Ryft studio must exit through the Ryft branch before Stripe routing"
)

assert.match(paymentService, /rebillingDetail\?: RyftRebillingDetail \| null/)
assert.match(paymentService, /rebillingDetail: input\.rebillingDetail \|\| undefined/)
assert.match(nativeClient, /public let provider: String\?/)
assert.match(nativeClient, /public let paymentSessionId: String\?/)
assert.match(nativeClient, /public let clientSecret: String\?/)
assert.match(nativeClient, /public let accountId: String\?/)
assert.match(nativeClient, /public let paymentType: String\?/)
assert.match(nativeClient, /public let requiresStoredCredential: Bool\?/)
assert.match(nativeClient, /"paymentSessionId": provider == "RYFT" \? providerPaymentId : ""/)

console.log("Ryft mobile payment checks passed")
