import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assertRyftConfirmationMatches,
  assertRyftPaymentAmount,
  assertRyftRebillingDetail,
  assertRyftSavedMethodSessionMatches,
  assertRyftStoredCredentialContext,
  buildRyftInitialRecurringDetail,
  buildRyftCreatePaymentOperationReservation,
  normalizeRyftCheckoutContext,
  readRyftCheckoutContext,
} from "../../src/lib/ryft-payment-safety"
import {
  ryftPaymentSessionPaymentMethodDetails,
  ryftPaymentSessionPaymentMethodId,
} from "../../src/lib/ryft/payment-method"

assert.equal(
  ryftPaymentSessionPaymentMethodId({
    type: "Card",
    tokenizedDetails: { id: "pmt_documented", stored: true },
  }),
  "pmt_documented"
)
assert.equal(ryftPaymentSessionPaymentMethodId({ id: "pmt_legacy_fixture" }), "pmt_legacy_fixture")
assert.equal(ryftPaymentSessionPaymentMethodId({ tokenizedDetails: { stored: false } }), null)
assert.deepEqual(
  ryftPaymentSessionPaymentMethodDetails({
    tokenizedDetails: { id: "pmt_not_stored", stored: false },
  }),
  { id: "pmt_not_stored", stored: false }
)

assert.doesNotThrow(() => assertRyftPaymentAmount(30))
assert.doesNotThrow(() => assertRyftPaymentAmount(2_500))
assert.throws(() => assertRyftPaymentAmount(29), /at least 30 minor currency units/)
assert.throws(() => assertRyftPaymentAmount(30.5), /at least 30 minor currency units/)

const initialRebillingDetail = buildRyftInitialRecurringDetail({
  intervalStart: new Date("2026-07-01T00:00:00.000Z"),
  intervalEnd: new Date("2026-08-01T00:00:00.000Z"),
})
assert.deepEqual(initialRebillingDetail, {
  amountVariance: "Fixed",
  numberOfDaysBetweenPayments: 31,
  currentPaymentNumber: 1,
})
assert.doesNotThrow(() => assertRyftRebillingDetail("Recurring", initialRebillingDetail))
assert.throws(
  () => assertRyftRebillingDetail("Recurring", undefined),
  /require rebilling details/
)
assert.throws(
  () =>
    assertRyftRebillingDetail("Recurring", {
      numberOfDaysBetweenPayments: 10_000,
    }),
  /rebilling details are invalid/
)

const reservationInput = {
  paymentId: "payment_1",
  studioId: "studio_1",
  clientId: "client_1",
  accountScopeId: "ac_ryft_1",
  amountMinor: 2_500,
  currency: "gbp",
  paymentType: "Recurring" as const,
  rebillingDetail: initialRebillingDetail,
  checkoutContext: {
    kind: "booking",
    storedCredentialUsage: "RECURRING" as const,
    consentSource: "test_recurring_checkout",
    requiresStoredCredential: true,
  },
}
const firstReservation = buildRyftCreatePaymentOperationReservation(reservationInput)
const replayReservation = buildRyftCreatePaymentOperationReservation({
  ...reservationInput,
  checkoutContext: {
    requiresStoredCredential: true,
    storedCredentialUsage: "RECURRING" as const,
    consentSource: "test_recurring_checkout",
    kind: "booking",
  },
})
assert.equal(firstReservation.operationKey, "create-payment:studio_1:payment_1")
assert.equal(
  firstReservation.requestFingerprint,
  replayReservation.requestFingerprint,
  "equivalent retries must share an operation fingerprint"
)
assert.notEqual(
  firstReservation.requestFingerprint,
  buildRyftCreatePaymentOperationReservation({
    ...reservationInput,
    amountMinor: 2_501,
  }).requestFingerprint,
  "an amount change must conflict instead of replaying a remote write"
)

assert.doesNotThrow(() =>
  assertRyftStoredCredentialContext("Standard", {
    kind: "booking",
    savedCredentialUsage: "UNSCHEDULED",
  })
)
assert.throws(
  () =>
    assertRyftStoredCredentialContext("Standard", {
      kind: "booking",
      storedCredentialUsage: "UNSCHEDULED",
      consentSource: "invalid_standard_storage",
      requiresStoredCredential: true,
    }),
  /cannot establish merchant-initiated charging authority/
)
assert.doesNotThrow(() =>
  assertRyftStoredCredentialContext("Unscheduled", {
    kind: "booking",
    storedCredentialUsage: "UNSCHEDULED",
    consentSource: "test_auto_renew_checkout",
    requiresStoredCredential: true,
  })
)

const matching = {
  session: {
    id: "ps_1",
    amount: 2_500,
    currency: "GBP",
    metadata: {
      localPaymentId: "payment_1",
      studioId: "studio_1",
      clientId: "client_1",
      contextKind: "booking",
    },
  },
  payment: { id: "payment_1", amount: 2_500, currency: "gbp" },
  paymentSessionId: "ps_1",
  studioId: "studio_1",
  clientId: "client_1",
  contextKind: "booking",
}
assert.doesNotThrow(() => assertRyftConfirmationMatches(matching))
assert.throws(
  () =>
    assertRyftConfirmationMatches({
      ...matching,
      session: { ...matching.session, amount: 2_499 },
    }),
  /does not match/
)
assert.throws(
  () =>
    assertRyftConfirmationMatches({
      ...matching,
      session: {
        ...matching.session,
        metadata: { ...matching.session.metadata, studioId: "studio_other" },
      },
    }),
  /does not match/
)
assert.throws(
  () =>
    assertRyftConfirmationMatches({
      ...matching,
      session: { ...matching.session, currency: "USD" },
    }),
  /does not match/
)

const matchingSavedMethodSession = {
  session: {
    ...matching.session,
    status: "Captured" as const,
    paymentType: "Unscheduled" as const,
    captureFlow: "Automatic" as const,
    customerDetails: { id: "cus_saved_1" },
    previousPayment: { id: "ps_initial_1" },
    paymentMethod: {
      type: "Card",
      tokenizedDetails: { id: "pmt_saved_1", stored: true },
    },
  },
  payment: matching.payment,
  paymentSessionId: "ps_1",
  studioId: "studio_1",
  clientId: "client_1",
  contextKind: "booking",
  providerCustomerId: "cus_saved_1",
  providerPaymentMethodId: "pmt_saved_1",
  previousPaymentSessionId: "ps_initial_1",
}
assert.doesNotThrow(() =>
  assertRyftSavedMethodSessionMatches(matchingSavedMethodSession)
)
assert.throws(
  () =>
    assertRyftSavedMethodSessionMatches({
      ...matchingSavedMethodSession,
      session: { ...matchingSavedMethodSession.session, paymentType: "Standard" },
    }),
  /exact unscheduled saved-card charge/
)
assert.throws(
  () =>
    assertRyftSavedMethodSessionMatches({
      ...matchingSavedMethodSession,
      session: {
        ...matchingSavedMethodSession.session,
        previousPayment: { id: "ps_other_origin" },
      },
    }),
  /exact unscheduled saved-card charge/
)
assert.throws(
  () =>
    assertRyftSavedMethodSessionMatches({
      ...matchingSavedMethodSession,
      session: {
        ...matchingSavedMethodSession.session,
        customerDetails: { id: "cus_other" },
      },
    }),
  /exact unscheduled saved-card charge/
)
assert.throws(
  () =>
    assertRyftSavedMethodSessionMatches({
      ...matchingSavedMethodSession,
      session: {
        ...matchingSavedMethodSession.session,
        paymentMethod: {
          type: "Card",
          tokenizedDetails: { id: "pmt_other", stored: true },
        },
      },
    }),
  /exact unscheduled saved-card charge/
)

assert.deepEqual(readRyftCheckoutContext({ kind: "booking" }), { kind: "booking" })
assert.throws(() => readRyftCheckoutContext(null), /context is missing or invalid/)
assert.deepEqual(
  normalizeRyftCheckoutContext({ kind: "booking", optional: undefined, count: 2 }),
  { kind: "booking", count: 2 }
)
const cyclicContext: Record<string, unknown> = { kind: "booking" }
cyclicContext.self = cyclicContext
assert.throws(() => normalizeRyftCheckoutContext(cyclicContext), /JSON-safe values/)

const root = process.cwd()
const service = readFileSync(join(root, "src/lib/ryft-payment-service.ts"), "utf8")
const consentService = readFileSync(join(root, "src/lib/ryft-consent-service.ts"), "utf8")
assert.match(service, /attemptCount:\s*0/)
assert.match(service, /RYFT_OPERATION_ALREADY_ATTEMPTED/)
assert.match(service, /discoverRyftCheckoutSession/)
assert.match(service, /operation\.attemptCount > 0[\s\S]*reconcileCustomerAfterAmbiguousWrite/)
assert.match(service, /assertCreatedRyftCustomer\(customer, input\)/)
assert.match(service, /\^\\\+\[1-9\]\\d\{6,14\}\$/)
assert.match(service, /assertRyftCheckoutSessionMatchesReservation/)
assert.match(service, /session\.customerDetails\?\.id !== input\.providerCustomerId/)
assert.match(service, /Ryft returned different recurring billing terms/)
assert.match(service, /session\.metadata\?\.localPaymentId === input\.payment\.id/)
assert.match(service, /Multiple Ryft Payment Sessions identify the same local checkout/)
assert.match(service, /RYFT_CAPTURE_TRANSACTION_MISSING/)
assert.match(service, /SELECT id FROM "Payment" WHERE id = \$\{input\.paymentId\} FOR UPDATE/)
assert.match(service, /Reserved Ryft payment checkout context cannot be changed/)
assert.match(service, /transaction\.status\?\.toLowerCase\(\) === "succeeded"/)
assert.match(service, /previousPayment:\s*\{ id: consent\.initialProviderPaymentId \}/)
assert.match(service, /providerCustomerId: method\.providerCustomerId/)
assert.match(service, /studioId: input\.studioId,[\s\S]*clientId: input\.clientId,[\s\S]*providerPaymentMethodId:/)
assert.match(service, /recordRyftStoredPaymentConsent\(tx,/)
assert.match(service, /context\.requiresStoredCredential[\s\S]{0,180}paymentMethod\.stored !== true/)
assert.match(service, /if \(!usage \|\| input\.context\.requiresStoredCredential !== true\) return null/)
assert.match(service, /input\.session\.paymentType !== expectedPaymentType/)
assert.match(service, /RYFT_INITIAL_CIT_REQUIRED/)
assert.match(service, /consents:[\s\S]*usage: input\.usage[\s\S]*status: "ACTIVE"/)
const savedMethodCharge = service.slice(
  service.indexOf("export async function chargeRyftSavedPaymentMethod")
)
assert.ok(
  savedMethodCharge.indexOf("const existingPaymentSessionId") <
    savedMethodCharge.indexOf("paymentSessions.create("),
  "a pinned Ryft session must be reconciled before any saved-card provider write"
)
assert.match(
  savedMethodCharge,
  /operation\.providerResourceId \|\| payment\.providerPaymentSessionId/
)
assert.match(
  savedMethodCharge,
  /paymentSessions\.get\(existingPaymentSessionId,[\s\S]{0,120}accountId: payment\.providerAccountScopeId/
)
assert.match(savedMethodCharge, /assertRyftSavedMethodSessionMatches/)
assert.match(savedMethodCharge, /status: operation\.providerResourceId \? "TERMINAL_FAILED" : "CANCELED"/)
assert.match(
  savedMethodCharge,
  /providerResourceId: session\.id,[\s\S]{0,220}projectRyftSavedMethodSession/
)
assert.match(consentService, /FOR UPDATE/)
assert.match(consentService, /\(latest\?\.consentVersion \|\| 0\) \+ 1/)
assert.doesNotMatch(
  consentService,
  /update:\s*\{[\s\S]{0,160}initialProviderPaymentId:\s*input\.session\.id/,
  "an existing consent origin must never be overwritten"
)

for (const route of [
  "create-payment-intent",
  "create-credit-purchase-intent",
  "create-subscription-intent",
  "charge-saved-card",
]) {
  const source = readFileSync(
    join(root, `src/app/api/booking/[subdomain]/${route}/route.ts`),
    "utf8"
  )
  assert.match(source, /resolvePaymentProviderForStudio/)
  assert.match(source, /PAYMENT_PROVIDER_RYFT/)
}

// Confirmation must follow the immutable provider pinned to the Payment, not
// the studio's current switch. This lets a checkout safely finish while an
// operator cuts over to Ryft or rolls back to Stripe.
for (const route of [
  "confirm-payment",
  "confirm-credit-purchase",
  "confirm-subscription",
]) {
  const source = readFileSync(
    join(root, `src/app/api/booking/[subdomain]/${route}/route.ts`),
    "utf8"
  )
  assert.match(source, /const paymentProvider = payment\.provider/)
  assert.match(source, /PAYMENT_PROVIDER_RYFT/)
  assert.match(source, /confirmAndFulfilCapturedRyftCheckout/)
  assert.doesNotMatch(source, /resolvePaymentProviderForStudio/)
}

console.log("Ryft booking payment checks passed")
