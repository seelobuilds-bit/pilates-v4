import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildCreditPurchaseSettlementPlan,
  buildLegacyCreditPurchaseSettlementPlan,
  hashCreditPurchaseStoredSettlementPlan,
  parseCreditPurchaseStoredSettlementPlan,
} from "../../src/lib/credit-purchase-settlement-plan"

function read(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

const createRoute = read(
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts"
)
const confirmRoute = read(
  "src/app/api/booking/[subdomain]/confirm-credit-purchase/route.ts"
)
const settlement = read("src/lib/credit-purchase-settlement.ts")
const settlementPlan = read("src/lib/credit-purchase-settlement-plan.ts")
const webhook = read("src/app/api/webhooks/stripe/route.ts")
const bookingPlans = read("src/lib/client-booking-plans.ts")
const bookPage = read("src/app/(booking)/[subdomain]/book/page.tsx")
const embedPage = read("src/app/(booking)/[subdomain]/embed/page.tsx")

assert.match(confirmRoute, /stripe\.paymentIntents\.retrieve/)
assert.match(
  confirmRoute,
  /settleSucceededCreditPurchase\(\{[\s\S]*paymentIntent,[\s\S]*paymentId: payment\.id/
)
assert.doesNotMatch(
  confirmRoute,
  /clientCreditGrant\.(?:create|update|updateMany)/,
  "browser confirmation must not carry a second credit implementation"
)

const historicalWebhookIndex = webhook.indexOf(
  'storedCreditSettlementKind === "historical_backup_booking_resolution"'
)
const creditWebhookIndex = webhook.indexOf(
  'storedCreditSettlementKind === "credit_purchase"'
)
const ordinaryBookingRecoveryIndex = webhook.indexOf(
  "const isBookingRecovery ="
)
assert.ok(
  historicalWebhookIndex >= 0 &&
    historicalWebhookIndex < creditWebhookIndex &&
    creditWebhookIndex < ordinaryBookingRecoveryIndex,
  "historical resolution and credits-only settlement must precede booking recovery"
)
assert.match(
  webhook.slice(creditWebhookIndex, ordinaryBookingRecoveryIndex),
  /paymentIntent\.metadata\?\.purchaseKind === "credits_only"[\s\S]*settlement\.kind === "MANUAL_REVIEW"[\s\S]*reason:[\s\S]*settlement\.reason[\s\S]*return/,
  "permanent conflicts must be logged and acknowledged instead of retried forever"
)
assert.match(
  webhook,
  /storedCreditSettlementKind = parseCreditPurchaseStoredSettlementPlan[\s\S]*storedCreditSettlementKind === "credit_purchase"/,
  "a valid persisted credit plan must route to canonical settlement even if provider metadata changed"
)
assert.match(settlementPlan, /kind: "credit_purchase"/)
assert.match(settlementPlan, /kind: "historical_backup_booking_resolution"/)
assert.match(settlementPlan, /kind: "legacy_credit_purchase"/)
assert.match(settlementPlan, /MAX_PAYMENT_AMOUNT_MINOR/)
assert.match(settlementPlan, /MAX_CREDITS_PER_PURCHASE/)
assert.match(settlementPlan, /purchaseStartedAt/)
assert.match(settlementPlan, /createHash\("sha256"\)/)

assert.match(createRoute, /purchaseAttemptId/)
assert.match(
  createRoute,
  /\(payment\.promotionRedemption\?\.id \|\| null\) !== expectedPromotionRedemptionId/,
  "a replay without a promotion must compare null to null instead of treating an absent relation as a mismatch"
)
assert.match(
  createRoute,
  /SELECT id FROM "Client" WHERE id = \$\{client\.id\}[\s\S]*FOR UPDATE/
)
assert.match(
  createRoute,
  /bookingSettlementPlan: plan,[\s\S]*bookingSettlementPlanHash: planHash/
)
assert.match(
  settlementPlan,
  /creditSettlementPlanVersion[\s\S]*creditSettlementPlanHash[\s\S]*creditPurchaseAttemptId/
)
assert.match(
  createRoute,
  /idempotencyKey: `credit-purchase-intent:\$\{durable\.payment\.id\}:\$\{purchaseAttemptId\}`/
)
assert.ok(
  createRoute.indexOf("bookingSettlementPlan: plan") <
    createRoute.lastIndexOf("stripe.paymentIntents.create"),
  "the immutable entitlement plan must be stored before Stripe can charge"
)
assert.match(
  webhook,
  /purchaseKind === "credits_only"[\s\S]*paymentByMetadata[\s\S]*matchesCreditPurchaseProviderMetadata/,
  "the webhook must recover the narrow provider-id attachment race from the exact hashed plan"
)
for (const page of [bookPage, embedPage]) {
  assert.match(page, /creditPurchaseAttemptIdRef/)
  assert.match(page, /paymentIntentCreationInFlightRef/)
  assert.match(
    page,
    /if \(paymentIntentCreationInFlightRef\.current\) return[\s\S]*paymentIntentCreationInFlightRef\.current = true/,
    "checkout must suppress concurrent PaymentIntent initialization requests",
  )
  assert.match(
    page,
    /data\.code === "CREDIT_PURCHASE_ATTEMPT_MISMATCH"[\s\S]*creditPurchaseAttemptIdRef\.current = null/,
    "a fail-closed commercial mismatch must start a fresh purchase attempt on explicit retry",
  )
  assert.match(page, /crypto\.randomUUID\(\)/)
  assert.match(page, /purchaseAttemptId:/)
  assert.match(
    page,
    /function resetPaymentIntentForPromotionChange\(\)[\s\S]{0,160}creditPurchaseAttemptIdRef\.current = null/,
    "a promotion change must start a fresh durable purchase attempt"
  )
}
assert.match(createRoute, /class CreditPurchaseAttemptMismatchError extends Error/)
assert.match(createRoute, /code: "CREDIT_PURCHASE_ATTEMPT_MISMATCH"/)

const transactionIndex = settlement.indexOf("const result = await db.$transaction")
const paymentLockIndex = settlement.indexOf(
  'FROM "Payment" WHERE id = ${payment.id} FOR UPDATE'
)
const allGrantLockIndex = settlement.indexOf(
  'FROM "ClientCreditGrant" WHERE "paymentId" = ${locked.id}'
)
const allLedgerLockIndex = settlement.indexOf(
  'FROM "ClientCreditLedger" WHERE "paymentId" = ${locked.id} AND delta > 0'
)
assert.ok(transactionIndex >= 0)
assert.ok(paymentLockIndex > transactionIndex)
assert.ok(allGrantLockIndex > paymentLockIndex)
assert.ok(allLedgerLockIndex > allGrantLockIndex)

assert.match(
  settlement,
  /paymentGrants\.length === 0 && positiveLedgers\.length === 0/
)
assert.match(
  settlement,
  /paymentGrants\.length === 1 && positiveLedgers\.length === 1/
)
assert.match(
  settlement,
  /noEntitlement[\s\S]*locked\.status === "SUCCEEDED"[\s\S]*SUCCEEDED_WITHOUT_ENTITLEMENT/
)
assert.match(settlement, /PARTIAL_OR_DUPLICATE_ENTITLEMENT/)
assert.match(settlement, /ENTITLEMENT_REPLAY_MISMATCH/)
assert.match(settlement, /creditSettlementPlanHash/)
assert.match(settlement, /creditPurchaseAttemptId/)
assert.match(settlement, /redeemPromotionForPayment\(tx, locked\.id\)/)
assert.match(settlement, /creditGrantExpiresAt\(lockedPlan\)/)
assert.match(settlement, /ledger\.reason !== "booking"/)
assert.match(settlement, /metadata\.includedCredits/)
assert.match(settlement, /metadata\.existingCreditsApplied === "0"/)
assert.match(settlement, /metadata\.sessionCount === "1"/)
assert.match(
  settlement,
  /locked\.status === "SUCCEEDED"[\s\S]*lockedPlan\.kind !== "legacy_credit_purchase"/,
  "only the exact legacy plan may recover from the predeploy SUCCEEDED + 0/0 race"
)
assert.match(
  settlement,
  /expectedKeys\.length === actualKeys\.length[\s\S]*actual\[key\] === plan\.exactProviderMetadata\[key\]/,
  "legacy settlement must compare the complete provider metadata key/value map"
)
assert.doesNotMatch(settlement, /setCustomerDefaultCardOnFileForRuntime/)
assert.match(
  confirmRoute,
  /followUpFailureMode: "log"/,
  "browser confirmation must not report a failure after the entitlement commits"
)
assert.match(
  settlement,
  /input\.followUpFailureMode !== "log"[\s\S]*throw error[\s\S]*Post-commit browser follow-up failed/,
  "webhooks must still propagate transient post-commit failures for Stripe retry"
)

const transactionEnd = settlement.indexOf(
  "if (result.kind === \"MANUAL_REVIEW\")"
)
const reconcileIndex = settlement.indexOf(
  "await reconcileFullyRefundedPaymentCreditEntitlements(payment.id)"
)
const automationIndex = settlement.indexOf(
  "await resyncClientBookingPlanAutomationsForClient"
)
assert.ok(transactionEnd > transactionIndex)
assert.ok(reconcileIndex > transactionEnd)
assert.ok(automationIndex > reconcileIndex)

assert.match(
  bookingPlans,
  /function selectExistingClientBookingPlanByOfferIdentity[\s\S]*const compatibleFallbackPlans/
)
assert.match(
  bookingPlans,
  /metadata: mergeBookingPlanOfferMetadata\(existing\.metadata, input\)/,
  "plan replays must preserve metadata while updating offer identity and expiry"
)
assert.match(
  bookingPlans,
  /SELECT id FROM "Client" WHERE id = \$\{input\.clientId\} AND "studioId" = \$\{input\.studioId\} FOR UPDATE/
)

const legacyMetadata = {
  autoRenew: "",
  bookingType: "intro",
  classTypeId: "class_type_legacy",
  classTypeName: "Mixed Level Reformer",
  clientId: "client_legacy_123",
  creditsPurchased: "4",
  currentIntervalEnd: "",
  currentIntervalStart: "2026-07-13T16:16:34.078Z",
  currentStripeProcessor: "backup",
  locationId: "location_legacy_123",
  locationName: "Riverflow",
  nextChargeAt: "",
  offerId: "intro-4",
  offerLabel: "Intro Offer",
  packExpiresAfterDays: "60",
  packSize: "4",
  purchaseKind: "credits_only",
  recurringInterval: "",
  recurringIntervalCount: "",
  studioId: "studio_legacy_123",
}
const legacyPlan = buildLegacyCreditPurchaseSettlementPlan({
  purchaseAttemptId:
    "legacy_payment_legacy_123_pi_legacy_1234567890",
  purchaseStartedAt: "2026-07-13T16:16:34.078Z",
  paymentId: "payment_legacy_123",
  paymentIntentId: "pi_legacy1234567890",
  studioId: "studio_legacy_123",
  clientId: "client_legacy_123",
  locationId: "location_legacy_123",
  locationName: "Riverflow",
  classTypeId: "class_type_legacy",
  classTypeName: "Mixed Level Reformer",
  currency: "eur",
  paymentAmountMinor: 6500,
  processor: "BACKUP",
  accountScopeId: "acct_legacy123",
  bookingType: "intro",
  offerId: "intro-4",
  offerLabel: "Intro Offer",
  creditsPurchased: 4,
  autoRenew: false,
  packExpiresAfterDays: 60,
  recurringInterval: null,
  recurringIntervalCount: null,
  currentIntervalStart: "2026-07-13T16:16:34.078Z",
  currentIntervalEnd: null,
  nextChargeAt: null,
  exactProviderMetadata: legacyMetadata,
})
assert.equal(legacyPlan.kind, "legacy_credit_purchase")
assert.deepEqual(parseCreditPurchaseStoredSettlementPlan(legacyPlan), legacyPlan)
assert.equal(hashCreditPurchaseStoredSettlementPlan(legacyPlan).length, 64)
assert.throws(
  () =>
    buildLegacyCreditPurchaseSettlementPlan({
      ...legacyPlan,
      exactProviderMetadata: { ...legacyMetadata, unexpected: "value" },
    }),
  /metadata key set is invalid/
)
assert.throws(
  () =>
    buildLegacyCreditPurchaseSettlementPlan({
      ...legacyPlan,
      exactProviderMetadata: { ...legacyMetadata, creditsPurchased: "5" },
    }),
  /does not match its plan/
)

const multiQuantitySinglePlan = buildCreditPurchaseSettlementPlan({
  purchaseAttemptId: "single_quantity_attempt_123456",
  purchaseStartedAt: "2026-07-29T12:00:00.000Z",
  paymentId: "payment_single_quantity",
  studioId: "studio_single_quantity",
  clientId: "client_single_quantity",
  locationId: "location_single_quantity",
  locationName: "Riverflow",
  classTypeId: "class_type_single_quantity",
  classTypeName: "Mixed Level Reformer",
  currency: "eur",
  paymentAmountMinor: 6000,
  processor: "BACKUP",
  accountScopeId: "acct_singlequantity",
  bookingType: "single",
  offerId: "single-credit",
  offerLabel: "3 credits",
  creditsPurchased: 3,
  autoRenew: false,
  packExpiresAfterDays: null,
  recurringInterval: null,
  recurringIntervalCount: null,
  currentIntervalStart: "2026-07-29T12:00:00.000Z",
  currentIntervalEnd: null,
  nextChargeAt: null,
})
assert.equal(multiQuantitySinglePlan.creditsPurchased, 3)

console.log("credit purchase durable settlement and replay checks passed")
