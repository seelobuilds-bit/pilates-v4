import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import type Stripe from "stripe"
import { db } from "@/lib/db"
import {
  normalizeCurrencyCode,
  toMajorCurrencyAmount,
  toMinorCurrencyAmount,
} from "@/lib/currency-minor-units"
import type { StripeProcessor } from "@/lib/stripe-payment-processor"
import { grantClientCredits } from "@/lib/location-scoped-credits"
import {
  resyncClientBookingPlanAutomationsForClient,
  upsertClientPackAutoRenewPlan,
  upsertClientRecurringBookingPlan,
} from "@/lib/client-booking-plans"
import { reconcileFullyRefundedPaymentCreditEntitlements } from "@/lib/payment-refund-service"
import { redeemPromotionForPayment } from "@/lib/promotions"
import { redeemSpecialOfferForPayment, specialOfferUseStillAvailable } from "@/lib/special-offers"
import {
  buildLegacyCreditPurchaseSettlementPlan,
  creditPurchaseExpiresAt,
  hashCreditPurchaseStoredSettlementPlan,
  matchesCreditPurchaseProviderMetadata,
  parseCreditPurchaseStoredSettlementPlan,
  type CreditPurchaseSettlementPlanV1,
  type CreditPurchaseStoredSettlementPlan,
  type HistoricalBackupBookingResolutionPlanV1,
  type LegacyCreditPurchaseSettlementPlanV1,
  type SettleableCreditPurchasePlanV1,
} from "@/lib/credit-purchase-settlement-plan"

const MANUAL_REVIEW_PREFIX = "[CREDIT_SETTLEMENT_MANUAL_REVIEW]"
const ACTIVE_REFUND_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
] as const

type ManualReviewReason =
  | "PAYMENT_MISSING"
  | "PAYMENT_OWNER_MISMATCH"
  | "SETTLEMENT_PLAN_MISSING"
  | "LEGACY_SUCCEEDED_WITHOUT_PLAN"
  | "SETTLEMENT_PLAN_INVALID"
  | "SETTLEMENT_PLAN_MISMATCH"
  | "PROVIDER_IDENTITY_MISMATCH"
  | "LOCATION_OR_CLASS_MISMATCH"
  | "REFUND_CONFLICT"
  | "SUCCEEDED_WITHOUT_ENTITLEMENT"
  | "PARTIAL_OR_DUPLICATE_ENTITLEMENT"
  | "POSSIBLE_EXTERNAL_REMEDY"
  | "ENTITLEMENT_REPLAY_MISMATCH"
  | "HISTORICAL_RESOLUTION_MISMATCH"
  // A special offer paid after its hold ran out, when the offer had no room left.
  | "OFFER_LIMIT_REACHED"

export type CreditPurchaseSettlementResult =
  | {
      kind: "GRANTED" | "ALREADY_GRANTED"
      creditsPurchased: number
      locationName: string
      offerLabel: string
      grantId: string
      balanceAfter: number | null
      planId: string | null
    }
  | {
      kind: "MANUALLY_RESOLVED"
      creditsPurchased: number
      grantId: string
      bookingIds: string[]
    }
  | { kind: "MANUAL_REVIEW"; reason: ManualReviewReason }

type CreditPurchaseSettlementInput = {
  paymentIntent: Stripe.PaymentIntent
  paymentId: string
  expectedStudioId: string
  expectedClientId: string
  processor: StripeProcessor
  accountScopeId: string | null
  followUpFailureMode?: "propagate" | "log"
  manualReviewMode?: "record" | "return"
}

type LegacyUnplannedReplayInput = Pick<
  CreditPurchaseSettlementInput,
  | "paymentIntent"
  | "paymentId"
  | "expectedStudioId"
  | "expectedClientId"
  | "processor"
  | "accountScopeId"
>

type PaymentForSettlement = {
  id: string
  amount: number
  currency: string
  status: string
  stripePaymentIntentId: string | null
  stripeChargeId: string | null
  stripeProcessor: string
  stripeConnectedAccountId: string | null
  receiptUrl: string | null
  failureMessage: string | null
  bookingSettlementPlan: Prisma.JsonValue | null
  bookingSettlementPlanHash: string | null
  studioId: string
  clientId: string
}

function stripeObjectId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id || null
}

function isJsonRecord(value: Prisma.JsonValue | null | undefined): value is Prisma.JsonObject {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function jsonString(value: Prisma.JsonValue | null | undefined, key: string) {
  if (!isJsonRecord(value)) return null
  return typeof value[key] === "string" ? value[key] : null
}

function sameDate(left: Date | null, rightIso: string | null) {
  if (!left || !rightIso) return left === null && rightIso === null
  return left.toISOString() === rightIso
}

function latestChargeReceipt(paymentIntent: Stripe.PaymentIntent) {
  return typeof paymentIntent.latest_charge === "object" &&
    paymentIntent.latest_charge
    ? paymentIntent.latest_charge.receipt_url
    : null
}

function validateBaseProviderIdentity(input: {
  paymentIntent: Stripe.PaymentIntent
  payment: PaymentForSettlement
  plan: CreditPurchaseStoredSettlementPlan
  planHash: string
  processor: StripeProcessor
  accountScopeId: string
}) {
  const { paymentIntent, payment, plan } = input
  const chargeId = stripeObjectId(paymentIntent.latest_charge)
  if (
    paymentIntent.status !== "succeeded" ||
    !Number.isSafeInteger(payment.amount) ||
    payment.amount <= 0 ||
    paymentIntent.amount !== payment.amount ||
    paymentIntent.amount_received !== payment.amount ||
    normalizeCurrencyCode(paymentIntent.currency) !==
      normalizeCurrencyCode(payment.currency) ||
    (payment.stripePaymentIntentId !== null &&
      payment.stripePaymentIntentId !== paymentIntent.id) ||
    !chargeId ||
    (payment.stripeChargeId && payment.stripeChargeId !== chargeId) ||
    payment.stripeProcessor !== input.processor ||
    payment.stripeConnectedAccountId !== input.accountScopeId ||
    payment.bookingSettlementPlanHash !== input.planHash ||
    payment.id !== plan.paymentId ||
    payment.studioId !== plan.studioId ||
    payment.clientId !== plan.clientId ||
    payment.amount !== plan.paymentAmountMinor ||
    normalizeCurrencyCode(payment.currency) !== plan.currency ||
    input.processor !== plan.processor ||
    input.accountScopeId !== plan.accountScopeId
  ) {
    return null
  }
  if (
    payment.bookingSettlementPlanHash !==
    hashCreditPurchaseStoredSettlementPlan(plan)
  ) {
    return null
  }
  return chargeId
}

function validateCreditPurchaseProviderMetadata(
  paymentIntent: Stripe.PaymentIntent,
  plan: CreditPurchaseSettlementPlanV1,
  planHash: string
) {
  return matchesCreditPurchaseProviderMetadata(
    paymentIntent.metadata || {},
    plan,
    planHash
  )
}

function validateLegacyCreditPurchaseProviderMetadata(
  paymentIntent: Stripe.PaymentIntent,
  plan: LegacyCreditPurchaseSettlementPlanV1
) {
  if (paymentIntent.id !== plan.paymentIntentId) return false
  const actual = paymentIntent.metadata || {}
  const expectedKeys = Object.keys(plan.exactProviderMetadata).sort()
  const actualKeys = Object.keys(actual).sort()
  return (
    expectedKeys.length === actualKeys.length &&
    expectedKeys.every(
      (key, index) =>
        key === actualKeys[index] && actual[key] === plan.exactProviderMetadata[key]
    )
  )
}

function legacyUnplannedPlanFromProvider(
  input: LegacyUnplannedReplayInput,
  paymentAmountMinor: number,
  currency: string
) {
  const metadata = input.paymentIntent.metadata || {}
  const integer = (value: string | undefined) => {
    if (!value || !/^\d+$/.test(value)) return null
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }
  const creditsPurchased = integer(metadata.creditsPurchased)
  const packExpiresAfterDays = metadata.packExpiresAfterDays
    ? integer(metadata.packExpiresAfterDays)
    : null
  const recurringIntervalCount = metadata.recurringIntervalCount
    ? integer(metadata.recurringIntervalCount)
    : null
  const autoRenew = metadata.autoRenew === "true"
    ? true
    : metadata.autoRenew === "false" || metadata.autoRenew === ""
      ? false
      : null
  if (!creditsPurchased || autoRenew === null || !input.accountScopeId) return null
  try {
    return buildLegacyCreditPurchaseSettlementPlan({
      purchaseAttemptId: `legacy_replay_${input.paymentId}_${input.paymentIntent.id}`,
      purchaseStartedAt: metadata.currentIntervalStart,
      paymentId: input.paymentId,
      paymentIntentId: input.paymentIntent.id,
      studioId: input.expectedStudioId,
      clientId: input.expectedClientId,
      locationId: metadata.locationId,
      locationName: metadata.locationName,
      classTypeId: metadata.classTypeId,
      classTypeName: metadata.classTypeName,
      currency,
      paymentAmountMinor,
      processor: input.processor,
      accountScopeId: input.accountScopeId,
      bookingType: metadata.bookingType as CreditPurchaseSettlementPlanV1["bookingType"],
      offerId: metadata.offerId,
      offerLabel: metadata.offerLabel,
      creditsPurchased,
      autoRenew,
      packExpiresAfterDays,
      recurringInterval: metadata.recurringInterval
        ? metadata.recurringInterval as "week" | "month"
        : null,
      recurringIntervalCount,
      currentIntervalStart: metadata.currentIntervalStart,
      currentIntervalEnd: metadata.currentIntervalEnd || null,
      nextChargeAt: metadata.nextChargeAt || null,
      exactProviderMetadata: { ...metadata },
    })
  } catch {
    return null
  }
}

/**
 * Read-only compatibility for a completed tab from the pre-plan credit flow.
 * It never creates, updates, reclassifies, or links anything. A success is
 * returned only for the exact one-grant/one-issuance entitlement already tied
 * to the succeeded Payment.
 */
export async function readExactLegacyUnplannedCreditPurchaseReplay(
  input: LegacyUnplannedReplayInput
): Promise<CreditPurchaseSettlementResult | null> {
  if (!input.accountScopeId) return null
  const payment = await db.payment.findUnique({
    where: { id: input.paymentId },
    select: {
      id: true,
      amount: true,
      currency: true,
      status: true,
      stripePaymentIntentId: true,
      stripeChargeId: true,
      stripeProcessor: true,
      stripeConnectedAccountId: true,
      bookingSettlementPlan: true,
      bookingSettlementPlanHash: true,
      studioId: true,
      clientId: true,
      refunds: { select: { id: true } },
    },
  })
  const chargeId = stripeObjectId(input.paymentIntent.latest_charge)
  if (
    !payment ||
    payment.status !== "SUCCEEDED" ||
    payment.bookingSettlementPlan !== null ||
    payment.bookingSettlementPlanHash !== null ||
    payment.studioId !== input.expectedStudioId ||
    payment.clientId !== input.expectedClientId ||
    payment.stripePaymentIntentId !== input.paymentIntent.id ||
    payment.stripeProcessor !== input.processor ||
    payment.stripeConnectedAccountId !== input.accountScopeId ||
    input.paymentIntent.status !== "succeeded" ||
    input.paymentIntent.amount !== payment.amount ||
    input.paymentIntent.amount_received !== payment.amount ||
    normalizeCurrencyCode(input.paymentIntent.currency) !==
      normalizeCurrencyCode(payment.currency) ||
    !chargeId ||
    (payment.stripeChargeId !== null && payment.stripeChargeId !== chargeId) ||
    payment.refunds.length !== 0
  ) {
    return null
  }
  const plan = legacyUnplannedPlanFromProvider(
    input,
    payment.amount,
    normalizeCurrencyCode(payment.currency)
  )
  if (!plan) return null
  const [grants, positiveLedgers] = await Promise.all([
    db.clientCreditGrant.findMany({
      where: { paymentId: payment.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    db.clientCreditLedger.findMany({
      where: { paymentId: payment.id, delta: { gt: 0 } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  ])
  if (grants.length !== 1 || positiveLedgers.length !== 1) return null
  const grant = grants[0]
  const ledger = positiveLedgers[0]
  const validStatusBalance =
    (grant.status === "ACTIVE" && grant.remainingCredits > 0) ||
    (grant.status === "USED" && grant.remainingCredits === 0) ||
    (grant.status === "EXPIRED" && grant.remainingCredits === 0)
  if (
    !validStatusBalance ||
    grant.kind !== expectedGrantKind(plan) ||
    grant.totalCredits !== plan.creditsPurchased ||
    grant.remainingCredits < 0 ||
    grant.remainingCredits > grant.totalCredits ||
    grant.studioId !== plan.studioId ||
    grant.clientId !== plan.clientId ||
    grant.locationId !== plan.locationId ||
    grant.paymentId !== payment.id ||
    grant.source !== "stripe" ||
    ledger.delta !== plan.creditsPurchased ||
    ledger.source !== "stripe" ||
    ledger.studioId !== plan.studioId ||
    ledger.clientId !== plan.clientId ||
    ledger.locationId !== plan.locationId ||
    ledger.bookingId !== null ||
    ledger.paymentId !== payment.id ||
    ledger.clientCreditGrantId !== grant.id ||
    ledger.clientBookingPlanId !== grant.clientBookingPlanId ||
    (ledger.reason !== "credit_purchase" &&
      ledger.reason !== "membership_initial_grant")
  ) {
    return null
  }
  return {
    kind: "ALREADY_GRANTED",
    creditsPurchased: plan.creditsPurchased,
    locationName: plan.locationName,
    offerLabel: plan.offerLabel,
    grantId: grant.id,
    balanceAfter: grant.remainingCredits,
    planId: grant.clientBookingPlanId,
  }
}

function isSettleableCreditPurchasePlan(
  plan: CreditPurchaseStoredSettlementPlan
): plan is SettleableCreditPurchasePlanV1 {
  return plan.kind === "credit_purchase" || plan.kind === "legacy_credit_purchase"
}

function parseClassSessionQuantities(value: string | undefined) {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed) || parsed.length !== 1) return null
    const entry = parsed[0]
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null
    const record = entry as Record<string, unknown>
    if (typeof record.classSessionId !== "string") return null
    const quantity = Number(record.quantity)
    if (!Number.isSafeInteger(quantity) || quantity <= 0) return null
    return { classSessionId: record.classSessionId, quantity }
  } catch {
    return null
  }
}

function parseOneStringId(value: string | undefined) {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) &&
      parsed.length === 1 &&
      typeof parsed[0] === "string"
      ? parsed[0]
      : null
  } catch {
    return null
  }
}

function validateHistoricalProviderMetadata(
  paymentIntent: Stripe.PaymentIntent,
  plan: HistoricalBackupBookingResolutionPlanV1
) {
  const metadata = paymentIntent.metadata || {}
  const quantities = parseClassSessionQuantities(
    metadata.classSessionQuantities
  )
  const listedClassSessionId = parseOneStringId(metadata.classSessionIds)
  return Boolean(
    !metadata.purchaseKind &&
      metadata.clientId === plan.clientId &&
      metadata.studioId === plan.studioId &&
      metadata.classSessionId === plan.classSessionId &&
      listedClassSessionId === plan.classSessionId &&
      metadata.sessionCount === "1" &&
      metadata.quantity === "1" &&
      metadata.totalBookedSeats === String(plan.creditsResolved) &&
      metadata.creditsPurchased === String(plan.creditsResolved) &&
      metadata.includedCredits === String(plan.creditsResolved) &&
      metadata.existingCreditsApplied === "0" &&
      metadata.currentStripeProcessor ===
        (plan.processor === "BACKUP" ? "backup" : "primary") &&
      quantities?.classSessionId === plan.classSessionId &&
      quantities.quantity === plan.creditsResolved
  )
}

async function markManualReview(paymentId: string, reason: ManualReviewReason) {
  console.error("[CREDIT SETTLEMENT] Permanent manual-review outcome", {
    paymentId,
    reason,
  })
  await db.payment.updateMany({
    where: { id: paymentId },
    data: { failureMessage: `${MANUAL_REVIEW_PREFIX} ${reason}` },
  })
  return { kind: "MANUAL_REVIEW" as const, reason }
}

async function manualReviewOutcome(
  input: CreditPurchaseSettlementInput,
  paymentId: string,
  reason: ManualReviewReason
) {
  if (input.manualReviewMode === "return") {
    console.error("[CREDIT SETTLEMENT] Manual-review outcome returned without mutation", {
      paymentId,
      reason,
    })
    return { kind: "MANUAL_REVIEW" as const, reason }
  }
  return markManualReview(paymentId, reason)
}

function expectedGrantKind(plan: SettleableCreditPurchasePlanV1) {
  return plan.bookingType === "recurring"
    ? ClientCreditGrantKind.MEMBERSHIP
    : ClientCreditGrantKind.PACK
}

function planNeedsBookingPlan(plan: SettleableCreditPurchasePlanV1) {
  return plan.bookingType === "recurring" ||
    (plan.bookingType === "pack" && plan.autoRenew)
}

function creditGrantExpiresAt(plan: SettleableCreditPurchasePlanV1) {
  return plan.bookingType === "recurring"
    ? plan.currentIntervalEnd
    : creditPurchaseExpiresAt(plan)
}

export function exactCreditPurchaseGrantAndLedger(input: {
  plan: SettleableCreditPurchasePlanV1
  planHash: string
  grant: {
    id: string
    kind: string
    status: string
    title: string
    totalCredits: number
    remainingCredits: number
    startsAt: Date
    expiresAt: Date | null
    amountPaid: number | null
    currency: string | null
    source: string | null
    metadata: Prisma.JsonValue | null
    studioId: string
    clientId: string
    locationId: string | null
    paymentId: string | null
    clientBookingPlanId: string | null
  }
  ledger: {
    id: string
    delta: number
    reason: string
    source: string | null
    metadata: Prisma.JsonValue | null
    studioId: string
    clientId: string
    locationId: string | null
    bookingId: string | null
    paymentId: string | null
    clientBookingPlanId: string | null
    clientCreditGrantId: string | null
  }
}) {
  const { plan, planHash, grant, ledger } = input
  const expectedExpiry = creditGrantExpiresAt(plan)
  const exactGrantMetadata =
    jsonString(grant.metadata, "purchaseKind") === "credits_only" &&
    jsonString(grant.metadata, "creditSettlementPlanHash") === planHash &&
    jsonString(grant.metadata, "creditPurchaseAttemptId") ===
      plan.purchaseAttemptId &&
    jsonString(grant.metadata, "bookingType") === plan.bookingType &&
    jsonString(grant.metadata, "offerId") === plan.offerId &&
    jsonString(grant.metadata, "classTypeId") === plan.classTypeId
  const exactLedgerMetadata =
    jsonString(ledger.metadata, "purchaseKind") === "credits_only" &&
    jsonString(ledger.metadata, "creditSettlementPlanHash") === planHash &&
    jsonString(ledger.metadata, "creditPurchaseAttemptId") ===
      plan.purchaseAttemptId
  const amountPaidMinor =
    grant.amountPaid === null || !grant.currency
      ? null
      : toMinorCurrencyAmount(grant.amountPaid, grant.currency)
  const exactStatusBalance =
    (grant.status === "ACTIVE" && grant.remainingCredits > 0) ||
    (grant.status === "USED" && grant.remainingCredits === 0) ||
    (grant.status === "EXPIRED" && grant.remainingCredits === 0)

  return Boolean(
    grant.kind === expectedGrantKind(plan) &&
      exactStatusBalance &&
      grant.title === plan.offerLabel &&
      grant.totalCredits === plan.creditsPurchased &&
      grant.remainingCredits >= 0 &&
      grant.remainingCredits <= grant.totalCredits &&
      sameDate(grant.startsAt, plan.purchaseStartedAt) &&
      sameDate(grant.expiresAt, expectedExpiry) &&
      amountPaidMinor === plan.paymentAmountMinor &&
      normalizeCurrencyCode(grant.currency || "") === plan.currency &&
      grant.source === "stripe" &&
      grant.studioId === plan.studioId &&
      grant.clientId === plan.clientId &&
      grant.locationId === plan.locationId &&
      grant.paymentId === plan.paymentId &&
      exactGrantMetadata &&
      ledger.delta === plan.creditsPurchased &&
      ledger.reason ===
        (plan.bookingType === "recurring"
          ? "membership_initial_grant"
          : "credit_purchase") &&
      ledger.source === "stripe" &&
      ledger.studioId === plan.studioId &&
      ledger.clientId === plan.clientId &&
      ledger.locationId === plan.locationId &&
      ledger.bookingId === null &&
      ledger.paymentId === plan.paymentId &&
      ledger.clientCreditGrantId === grant.id &&
      ledger.clientBookingPlanId === grant.clientBookingPlanId &&
      exactLedgerMetadata
  )
}

async function exactLinkedBookingPlan(
  tx: Prisma.TransactionClient,
  plan: SettleableCreditPurchasePlanV1,
  planId: string | null
) {
  if (!planNeedsBookingPlan(plan)) return planId === null
  if (!planId) return false
  const linked = await tx.clientBookingPlan.findUnique({
    where: { id: planId },
    select: {
      kind: true,
      studioId: true,
      clientId: true,
      locationId: true,
      classTypeName: true,
      stripeProcessor: true,
      stripeConnectedAccountId: true,
      metadata: true,
    },
  })
  return Boolean(
    linked &&
      linked.kind === (plan.bookingType === "recurring" ? "MEMBERSHIP" : "PACK") &&
      linked.studioId === plan.studioId &&
      linked.clientId === plan.clientId &&
      linked.locationId === plan.locationId &&
      linked.classTypeName === plan.classTypeName &&
      linked.stripeProcessor === plan.processor &&
      linked.stripeConnectedAccountId === plan.accountScopeId &&
      jsonString(linked.metadata, "offerId") === plan.offerId
  )
}

async function createAndLinkPlan(input: {
  tx: Prisma.TransactionClient
  plan: SettleableCreditPurchasePlanV1
  paymentMethodId: string | null
  customerId: string | null
  grantId: string
}) {
  const { tx, plan } = input
  if (!planNeedsBookingPlan(plan)) return null
  if (!input.paymentMethodId) {
    throw new Error("A renewable credit purchase has no Stripe payment method")
  }

  const linked =
    plan.bookingType === "pack"
      ? await upsertClientPackAutoRenewPlan(
          {
            studioId: plan.studioId,
            clientId: plan.clientId,
            classTypeName: plan.classTypeName,
            teacherName: "Any teacher",
            locationName: plan.locationName,
            creditsPerRenewal: plan.creditsPurchased,
            pricePerCycle: toMajorCurrencyAmount(
              plan.paymentAmountMinor,
              plan.currency
            ),
            currency: plan.currency,
            stripePaymentMethodId: input.paymentMethodId,
            stripeConnectedAccountId: plan.accountScopeId,
            stripeProcessor: plan.processor,
            stripeCustomerId: input.customerId,
            locationId: plan.locationId,
            expiresAfterDays: plan.packExpiresAfterDays,
            offerId: plan.offerId,
          },
          { tx }
        )
      : await upsertClientRecurringBookingPlan(
          {
            studioId: plan.studioId,
            clientId: plan.clientId,
            classTypeName: plan.classTypeName,
            teacherName: "Any teacher",
            locationName: plan.locationName,
            pricePerCycle: toMajorCurrencyAmount(
              plan.paymentAmountMinor,
              plan.currency
            ),
            currency: plan.currency,
            stripePaymentMethodId: input.paymentMethodId,
            stripeConnectedAccountId: plan.accountScopeId,
            stripeProcessor: plan.processor,
            stripeCustomerId: input.customerId,
            nextChargeAt: plan.nextChargeAt
              ? new Date(plan.nextChargeAt)
              : null,
            locationId: plan.locationId,
            title: plan.offerLabel,
            description: `${plan.creditsPurchased} class credit${
              plan.creditsPurchased === 1 ? "" : "s"
            } per billing period.`,
            billingInterval: plan.recurringInterval!,
            billingIntervalCount: plan.recurringIntervalCount!,
            creditsPerInterval: plan.creditsPurchased,
            currentIntervalStart: new Date(plan.currentIntervalStart),
            currentIntervalEnd: new Date(plan.currentIntervalEnd!),
            offerId: plan.offerId,
          },
          { tx }
        )

  const grantLink = await tx.clientCreditGrant.updateMany({
    where: {
      id: input.grantId,
      paymentId: plan.paymentId,
      studioId: plan.studioId,
      clientId: plan.clientId,
      clientBookingPlanId: null,
    },
    data: { clientBookingPlanId: linked.id },
  })
  const ledgerLink = await tx.clientCreditLedger.updateMany({
    where: {
      paymentId: plan.paymentId,
      studioId: plan.studioId,
      clientId: plan.clientId,
      clientCreditGrantId: input.grantId,
      delta: { gt: 0 },
      clientBookingPlanId: null,
    },
    data: { clientBookingPlanId: linked.id },
  })
  if (grantLink.count !== 1 || ledgerLink.count !== 1) {
    throw new Error("Credit purchase plan linkage changed during settlement")
  }
  return linked.id
}

async function validateHistoricalResolution(
  tx: Prisma.TransactionClient,
  plan: HistoricalBackupBookingResolutionPlanV1,
  paymentGrantCount: number,
  paymentPositiveLedgerCount: number
) {
  if (paymentGrantCount !== 0 || paymentPositiveLedgerCount !== 0) return false

  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE id = ${plan.manualGrantId} ORDER BY id FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ClientCreditLedger" WHERE "clientCreditGrantId" = ${plan.manualGrantId} ORDER BY id FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "Booking" WHERE id IN (${Prisma.join(plan.bookingIds)}) ORDER BY id FOR UPDATE`
  )

  const [grant, ledgers, bookings] = await Promise.all([
    tx.clientCreditGrant.findUnique({
      where: { id: plan.manualGrantId },
      select: {
        id: true,
        kind: true,
        status: true,
        title: true,
        totalCredits: true,
        remainingCredits: true,
        studioId: true,
        clientId: true,
        locationId: true,
        paymentId: true,
        clientBookingPlanId: true,
        source: true,
      },
    }),
    tx.clientCreditLedger.findMany({
      where: { clientCreditGrantId: plan.manualGrantId },
      orderBy: [{ id: "asc" }],
      select: {
        id: true,
        delta: true,
        reason: true,
        source: true,
        studioId: true,
        clientId: true,
        locationId: true,
        bookingId: true,
        paymentId: true,
        clientBookingPlanId: true,
        clientCreditGrantId: true,
      },
    }),
    tx.booking.findMany({
      where: { id: { in: plan.bookingIds } },
      orderBy: [{ id: "asc" }],
      select: {
        id: true,
        status: true,
        studioId: true,
        clientId: true,
        classSessionId: true,
        paymentId: true,
        bookingGroupId: true,
        seatNumber: true,
        isPrimarySeat: true,
      },
    }),
  ])
  if (
    !grant ||
    grant.kind !== "MANUAL" ||
    grant.status !== "USED" ||
    grant.title !== "Manual credit adjustment" ||
    grant.totalCredits !== plan.creditsResolved ||
    grant.remainingCredits !== 0 ||
    grant.studioId !== plan.studioId ||
    grant.clientId !== plan.clientId ||
    grant.locationId !== null ||
    grant.paymentId !== null ||
    grant.clientBookingPlanId !== null ||
    grant.source !== "studio_manual_credit_adjustment" ||
    ledgers.length !== plan.creditsResolved + 1 ||
    bookings.length !== plan.creditsResolved
  ) {
    return false
  }

  const issuance = ledgers.filter((ledger) => ledger.delta > 0)
  const debits = ledgers.filter((ledger) => ledger.delta < 0)
  if (
    issuance.length !== 1 ||
    issuance[0].id !== plan.manualIssuanceLedgerId ||
    issuance[0].delta !== plan.creditsResolved ||
    issuance[0].reason !== `Manual credit adjustment: +${plan.creditsResolved}` ||
    issuance[0].source !== "studio_manual_credit_adjustment" ||
    issuance[0].studioId !== plan.studioId ||
    issuance[0].clientId !== plan.clientId ||
    issuance[0].locationId !== null ||
    issuance[0].bookingId !== null ||
    issuance[0].paymentId !== null ||
    issuance[0].clientBookingPlanId !== null ||
    issuance[0].clientCreditGrantId !== plan.manualGrantId ||
    debits.length !== plan.creditsResolved ||
    debits.some(
      (ledger) =>
        !plan.bookingDebitLedgerIds.includes(ledger.id) ||
        !ledger.bookingId ||
        !plan.bookingIds.includes(ledger.bookingId) ||
        ledger.delta !== -1 ||
        ledger.reason !== "booking" ||
        ledger.source !== "client_booking" ||
        ledger.studioId !== plan.studioId ||
        ledger.clientId !== plan.clientId ||
        ledger.locationId !== plan.locationId ||
        ledger.paymentId !== null ||
        ledger.clientBookingPlanId !== null ||
        ledger.clientCreditGrantId !== plan.manualGrantId
    )
  ) {
    return false
  }

  const seats = bookings.map((booking) => booking.seatNumber).sort()
  return (
    seats.length === 2 &&
    seats[0] === 1 &&
    seats[1] === 2 &&
    bookings.filter((booking) => booking.isPrimarySeat).length === 1 &&
    bookings.every(
      (booking) =>
        booking.status === "CONFIRMED" &&
        booking.studioId === plan.studioId &&
        booking.clientId === plan.clientId &&
        booking.classSessionId === plan.classSessionId &&
        booking.paymentId === null &&
        booking.bookingGroupId === plan.bookingGroupId
    )
  )
}

/**
 * Canonical, retry-safe settlement for standalone credit purchases and the one
 * explicitly recorded historical backup booking resolution. Browser and
 * webhook callers share this function.
 */
export async function settleSucceededCreditPurchase(
  input: CreditPurchaseSettlementInput
): Promise<CreditPurchaseSettlementResult> {
  if (!input.accountScopeId) {
    return manualReviewOutcome(input, input.paymentId, "PROVIDER_IDENTITY_MISMATCH")
  }

  const [payment, studio] = await Promise.all([
    db.payment.findUnique({
      where: { id: input.paymentId },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        stripePaymentIntentId: true,
        stripeChargeId: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
        receiptUrl: true,
        failureMessage: true,
        bookingSettlementPlan: true,
        bookingSettlementPlanHash: true,
        studioId: true,
        clientId: true,
      },
    }),
    db.studio.findUnique({
      where: { id: input.expectedStudioId },
      select: {
        id: true,
        locationScopedCreditsEnabled: true,
      },
    }),
  ])
  if (!payment || !studio) {
    return manualReviewOutcome(input, input.paymentId, "PAYMENT_MISSING")
  }
  if (
    payment.studioId !== input.expectedStudioId ||
    payment.clientId !== input.expectedClientId
  ) {
    return manualReviewOutcome(input, input.paymentId, "PAYMENT_OWNER_MISMATCH")
  }
  if (!payment.bookingSettlementPlan || !payment.bookingSettlementPlanHash) {
    return manualReviewOutcome(
      input,
      payment.id,
      payment.status === "SUCCEEDED"
        ? "LEGACY_SUCCEEDED_WITHOUT_PLAN"
        : "SETTLEMENT_PLAN_MISSING"
    )
  }

  let plan: CreditPurchaseStoredSettlementPlan
  try {
    plan = parseCreditPurchaseStoredSettlementPlan(
      payment.bookingSettlementPlan
    )
  } catch {
    return manualReviewOutcome(input, payment.id, "SETTLEMENT_PLAN_INVALID")
  }
  const planHash = hashCreditPurchaseStoredSettlementPlan(plan)
  if (planHash !== payment.bookingSettlementPlanHash) {
    return manualReviewOutcome(input, payment.id, "SETTLEMENT_PLAN_MISMATCH")
  }
  const chargeId = validateBaseProviderIdentity({
    paymentIntent: input.paymentIntent,
    payment,
    plan,
    planHash,
    processor: input.processor,
    accountScopeId: input.accountScopeId,
  })
  if (!chargeId) {
    return manualReviewOutcome(input, payment.id, "PROVIDER_IDENTITY_MISMATCH")
  }
  if (
    plan.kind === "credit_purchase" &&
    !validateCreditPurchaseProviderMetadata(input.paymentIntent, plan, planHash)
  ) {
    return manualReviewOutcome(input, payment.id, "PROVIDER_IDENTITY_MISMATCH")
  }
  if (
    plan.kind === "legacy_credit_purchase" &&
    !validateLegacyCreditPurchaseProviderMetadata(input.paymentIntent, plan)
  ) {
    return manualReviewOutcome(input, payment.id, "PROVIDER_IDENTITY_MISMATCH")
  }
  if (
    plan.kind === "historical_backup_booking_resolution" &&
    (!validateHistoricalProviderMetadata(input.paymentIntent, plan) ||
      input.paymentIntent.id !== plan.paymentIntentId)
  ) {
    return manualReviewOutcome(input, payment.id, "PROVIDER_IDENTITY_MISMATCH")
  }

  if (isSettleableCreditPurchasePlan(plan)) {
    const [location, classType] = await Promise.all([
      db.location.findFirst({
        where: { id: plan.locationId, studioId: plan.studioId },
        select: { id: true, name: true },
      }),
      db.classType.findFirst({
        where: { id: plan.classTypeId, studioId: plan.studioId },
        select: { id: true, name: true },
      }),
    ])
    if (
      !location ||
      !classType ||
      location.id !== plan.locationId ||
      classType.id !== plan.classTypeId
    ) {
      return manualReviewOutcome(input, payment.id, "LOCATION_OR_CLASS_MISMATCH")
    }
  }

  const paymentMethodId = stripeObjectId(input.paymentIntent.payment_method)
  const customerId = stripeObjectId(input.paymentIntent.customer)
  const result = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
    )
    const locked = await tx.payment.findUnique({
      where: { id: payment.id },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        stripePaymentIntentId: true,
        stripeChargeId: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
        receiptUrl: true,
        failureMessage: true,
        bookingSettlementPlan: true,
        bookingSettlementPlanHash: true,
        studioId: true,
        clientId: true,
        refunds: {
          where: { status: { in: [...ACTIVE_REFUND_STATUSES] } },
          select: { id: true },
        },
      },
    })
    if (!locked) {
      return { kind: "MANUAL_REVIEW" as const, reason: "PAYMENT_MISSING" as const }
    }
    let lockedPlan: CreditPurchaseStoredSettlementPlan
    try {
      lockedPlan = parseCreditPurchaseStoredSettlementPlan(
        locked.bookingSettlementPlan
      )
    } catch {
      return {
        kind: "MANUAL_REVIEW" as const,
        reason: "SETTLEMENT_PLAN_INVALID" as const,
      }
    }
    if (
      hashCreditPurchaseStoredSettlementPlan(lockedPlan) !== planHash ||
      locked.bookingSettlementPlanHash !== planHash ||
      !validateBaseProviderIdentity({
        paymentIntent: input.paymentIntent,
        payment: locked,
        plan: lockedPlan,
        planHash,
        processor: input.processor,
        accountScopeId: input.accountScopeId!,
      })
    ) {
      return {
        kind: "MANUAL_REVIEW" as const,
        reason: "SETTLEMENT_PLAN_MISMATCH" as const,
      }
    }
    if (
      locked.status === "REFUNDED" ||
      locked.status === "PARTIALLY_REFUNDED" ||
      locked.refunds.length > 0
    ) {
      return {
        kind: "MANUAL_REVIEW" as const,
        reason: "REFUND_CONFLICT" as const,
      }
    }

    // Global lock order for entitlement settlement: Payment, every grant tied
    // to that Payment, then every positive issuance ledger tied to it.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE "paymentId" = ${locked.id} ORDER BY id FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientCreditLedger" WHERE "paymentId" = ${locked.id} AND delta > 0 ORDER BY id FOR UPDATE`
    )
    const [paymentGrants, positiveLedgers] = await Promise.all([
      tx.clientCreditGrant.findMany({
        where: { paymentId: locked.id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          kind: true,
          status: true,
          title: true,
          totalCredits: true,
          remainingCredits: true,
          startsAt: true,
          expiresAt: true,
          amountPaid: true,
          currency: true,
          source: true,
          metadata: true,
          studioId: true,
          clientId: true,
          locationId: true,
          paymentId: true,
          clientBookingPlanId: true,
        },
      }),
      tx.clientCreditLedger.findMany({
        where: { paymentId: locked.id, delta: { gt: 0 } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          delta: true,
          reason: true,
          source: true,
          metadata: true,
          studioId: true,
          clientId: true,
          locationId: true,
          bookingId: true,
          paymentId: true,
          clientBookingPlanId: true,
          clientCreditGrantId: true,
          balanceAfter: true,
        },
      }),
    ])

    if (lockedPlan.kind === "historical_backup_booking_resolution") {
      const exact = await validateHistoricalResolution(
        tx,
        lockedPlan,
        paymentGrants.length,
        positiveLedgers.length
      )
      if (!exact) {
        return {
          kind: "MANUAL_REVIEW" as const,
          reason: "HISTORICAL_RESOLUTION_MISMATCH" as const,
        }
      }
      await tx.payment.update({
        where: { id: locked.id },
        data: {
          status: "SUCCEEDED",
          stripePaymentIntentId: input.paymentIntent.id,
          stripeChargeId: chargeId,
          netAmount: input.paymentIntent.amount_received,
          receiptUrl:
            latestChargeReceipt(input.paymentIntent) || locked.receiptUrl,
          stripeConnectedAccountId: input.accountScopeId,
          stripeProcessor: input.processor,
          failureMessage: null,
        },
      })
      return {
        kind: "MANUALLY_RESOLVED" as const,
        creditsPurchased: lockedPlan.creditsResolved,
        grantId: lockedPlan.manualGrantId,
        bookingIds: lockedPlan.bookingIds,
      }
    }

    const noEntitlement = paymentGrants.length === 0 && positiveLedgers.length === 0
    const exactReplayShape =
      paymentGrants.length === 1 && positiveLedgers.length === 1
    if (!noEntitlement && !exactReplayShape) {
      return {
        kind: "MANUAL_REVIEW" as const,
        reason: "PARTIAL_OR_DUPLICATE_ENTITLEMENT" as const,
      }
    }
    if (noEntitlement && lockedPlan.kind === "legacy_credit_purchase") {
      // A legacy payment may have been made whole manually before its durable
      // plan was sealed. Lock the client and fail closed if any later value was
      // issued outside this Payment; otherwise a delayed success could grant it
      // twice. Modern purchases never use this historical exception.
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Client" WHERE id = ${lockedPlan.clientId} AND "studioId" = ${lockedPlan.studioId} FOR UPDATE`
      )
      const [possibleGrants, possibleLedgers] = await Promise.all([
        tx.clientCreditGrant.count({
          where: {
            studioId: lockedPlan.studioId,
            clientId: lockedPlan.clientId,
            createdAt: { gte: new Date(lockedPlan.purchaseStartedAt) },
            OR: [
              { paymentId: null },
              { paymentId: { not: locked.id } },
            ],
          },
        }),
        tx.clientCreditLedger.count({
          where: {
            studioId: lockedPlan.studioId,
            clientId: lockedPlan.clientId,
            delta: { gt: 0 },
            createdAt: { gte: new Date(lockedPlan.purchaseStartedAt) },
            OR: [
              { paymentId: null },
              { paymentId: { not: locked.id } },
            ],
          },
        }),
      ])
      if (possibleGrants > 0 || possibleLedgers > 0) {
        return {
          kind: "MANUAL_REVIEW" as const,
          reason: "POSSIBLE_EXTERNAL_REMEDY" as const,
        }
      }
    }
    if (
      noEntitlement &&
      locked.status === "SUCCEEDED" &&
      lockedPlan.kind !== "legacy_credit_purchase"
    ) {
      return {
        kind: "MANUAL_REVIEW" as const,
        reason: "SUCCEEDED_WITHOUT_ENTITLEMENT" as const,
      }
    }

    // A special offer bought without a class: a hold that ran out only counts
    // if the offer still has room (the same rule as booking checkouts).
    if (!(await specialOfferUseStillAvailable(tx, locked.id))) {
      return {
        kind: "MANUAL_REVIEW" as const,
        reason: "OFFER_LIMIT_REACHED" as const,
      }
    }

    // The entitlement and discount redemption commit together. Replays are
    // harmless because only a still-RESERVED redemption can transition.
    await redeemPromotionForPayment(tx, locked.id)
    await redeemSpecialOfferForPayment(tx, locked.id)

    if (exactReplayShape) {
      const grantId = paymentGrants[0].id
      const balanceAfter = positiveLedgers[0].balanceAfter
      const planId = paymentGrants[0].clientBookingPlanId
      if (
        !exactCreditPurchaseGrantAndLedger({
          plan: lockedPlan,
          planHash,
          grant: paymentGrants[0],
          ledger: positiveLedgers[0],
        }) ||
        !(await exactLinkedBookingPlan(tx, lockedPlan, planId))
      ) {
        return {
          kind: "MANUAL_REVIEW" as const,
          reason: "ENTITLEMENT_REPLAY_MISMATCH" as const,
        }
      }
      await tx.payment.update({
        where: { id: locked.id },
        data: {
          status: "SUCCEEDED",
          stripePaymentIntentId: input.paymentIntent.id,
          stripeChargeId: chargeId,
          netAmount: input.paymentIntent.amount_received,
          receiptUrl:
            latestChargeReceipt(input.paymentIntent) || locked.receiptUrl,
          stripeConnectedAccountId: input.accountScopeId,
          stripeProcessor: input.processor,
          failureMessage: null,
        },
      })
      return {
        kind: "ALREADY_GRANTED" as const,
        grantId,
        balanceAfter,
        planId,
      }
    }

    await tx.payment.update({
      where: { id: locked.id },
      data: {
        status: "SUCCEEDED",
        stripePaymentIntentId: input.paymentIntent.id,
        stripeChargeId: chargeId,
        netAmount: input.paymentIntent.amount_received,
        receiptUrl: latestChargeReceipt(input.paymentIntent) || locked.receiptUrl,
        stripeConnectedAccountId: input.accountScopeId,
        stripeProcessor: input.processor,
        failureMessage: null,
      },
    })

    let grantId: string
    let balanceAfter: number | null
    let planId: string | null
    if (noEntitlement) {
      const evidence = {
        purchaseKind: "credits_only",
        creditSettlementPlanHash: planHash,
        creditPurchaseAttemptId: lockedPlan.purchaseAttemptId,
      }
      const granted = await grantClientCredits(tx, {
        studio,
        studioId: lockedPlan.studioId,
        clientId: lockedPlan.clientId,
        locationId: lockedPlan.locationId,
        amount: lockedPlan.creditsPurchased,
        ledger: {
          reason:
            lockedPlan.bookingType === "recurring"
              ? "membership_initial_grant"
              : "credit_purchase",
          source: "stripe",
          paymentId: locked.id,
          metadata: evidence,
        },
        grant: {
          kind: expectedGrantKind(lockedPlan),
          title: lockedPlan.offerLabel,
          startsAt: new Date(lockedPlan.purchaseStartedAt),
          expiresAt: creditGrantExpiresAt(lockedPlan)
            ? new Date(creditGrantExpiresAt(lockedPlan)!)
            : null,
          amountPaid: toMajorCurrencyAmount(
            lockedPlan.paymentAmountMinor,
            lockedPlan.currency
          ),
          currency: lockedPlan.currency,
          metadata: {
            ...evidence,
            bookingType: lockedPlan.bookingType,
            offerId: lockedPlan.offerId,
            offerLabel: lockedPlan.offerLabel,
            classTypeId: lockedPlan.classTypeId,
            classTypeName: lockedPlan.classTypeName,
            locationId: lockedPlan.locationId,
            locationName: lockedPlan.locationName,
          },
        },
      })
      if (!granted.grantId) {
        throw new Error("Credit purchase did not create its planned grant")
      }
      grantId = granted.grantId
      balanceAfter = granted.balanceAfter
      planId = await createAndLinkPlan({
        tx,
        plan: lockedPlan,
        paymentMethodId,
        customerId,
        grantId,
      })

      const [createdGrants, createdLedgers] = await Promise.all([
        tx.clientCreditGrant.findMany({
          where: { paymentId: locked.id },
          select: {
            id: true,
            kind: true,
            status: true,
            title: true,
            totalCredits: true,
            remainingCredits: true,
            startsAt: true,
            expiresAt: true,
            amountPaid: true,
            currency: true,
            source: true,
            metadata: true,
            studioId: true,
            clientId: true,
            locationId: true,
            paymentId: true,
            clientBookingPlanId: true,
          },
        }),
        tx.clientCreditLedger.findMany({
          where: { paymentId: locked.id, delta: { gt: 0 } },
          select: {
            id: true,
            delta: true,
            reason: true,
            source: true,
            metadata: true,
            studioId: true,
            clientId: true,
            locationId: true,
            bookingId: true,
            paymentId: true,
            clientBookingPlanId: true,
            clientCreditGrantId: true,
          },
        }),
      ])
      if (
        createdGrants.length !== 1 ||
        createdLedgers.length !== 1 ||
        !exactCreditPurchaseGrantAndLedger({
          plan: lockedPlan,
          planHash,
          grant: createdGrants[0],
          ledger: createdLedgers[0],
        }) ||
        !(await exactLinkedBookingPlan(tx, lockedPlan, planId))
      ) {
        throw new Error("Created credit entitlement failed exact verification")
      }
      return {
        kind: "GRANTED" as const,
        grantId,
        balanceAfter,
        planId,
      }
    }

    throw new Error("Credit settlement reached an impossible entitlement shape")
  }, { maxWait: 10_000, timeout: 30_000 })

  if (result.kind === "MANUAL_REVIEW") {
    return manualReviewOutcome(input, payment.id, result.reason)
  }
  if (result.kind === "MANUALLY_RESOLVED") return result

  // These follow-ups intentionally run on replay as well. Webhook callers
  // propagate transient failures so Stripe retries the exact 1/1 entitlement
  // and these jobs. Browser callers log a post-commit failure and still report
  // the paid entitlement as successful; otherwise a client could start a new
  // checkout for value which is already safely committed.
  try {
    await reconcileFullyRefundedPaymentCreditEntitlements(payment.id)
    if (result.planId) {
      await resyncClientBookingPlanAutomationsForClient(
        plan.studioId,
        plan.clientId
      )
    }
  } catch (error) {
    if (input.followUpFailureMode !== "log") throw error
    console.error(
      "[CREDIT SETTLEMENT] Post-commit browser follow-up failed; the payment and entitlement remain committed",
      {
        paymentId: payment.id,
        studioId: plan.studioId,
        clientId: plan.clientId,
        planId: result.planId,
      },
      error
    )
  }

  return {
    ...result,
    creditsPurchased: isSettleableCreditPurchasePlan(plan)
      ? plan.creditsPurchased
      : 0,
    locationName: isSettleableCreditPurchasePlan(plan) ? plan.locationName : "",
    offerLabel: isSettleableCreditPurchasePlan(plan) ? plan.offerLabel : "",
  }
}
