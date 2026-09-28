import { Prisma, type Payment, type PaymentRefund } from "@prisma/client"
import type Stripe from "stripe"
import { db } from "./db"
import {
  toMajorCurrencyAmount,
  toMinorCurrencyAmount,
} from "./currency-minor-units"
import {
  assertPaymentRefundCapacity,
  buildStripeRefundIdempotencyKey,
  createStripeRefundForRuntime,
  derivePaymentRefundAggregate,
  isTerminalPaymentRefundStatus,
  LEGACY_PAYMENT_REFUND_BASELINE_OPERATION_KEY,
  PAYMENT_REFUND_SOURCE_LEGACY_BASELINE,
  requirePinnedPaymentRefundScope,
  resolvePaymentRefundStatusTransition,
  retrieveStripeRefundForRuntime,
  snapshotStripeRefundLifecycle,
  StripeRefundInvariantError,
  type PaymentRefundAggregate,
  type PaymentRefundLifecycleStatus,
} from "./stripe-refunds"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  type StripeProcessor,
  type StripeRuntime,
} from "./stripe-payment-processor"
import { revokeUnusedCreditsForFullyRefundedPayment } from "./location-scoped-credits"
import { finalizeFullyRefundedMembershipLifecycleForPayment } from "./refunded-membership-reservation-cleanup"
import { revokeVaultAccessForFullyRefundedPayment } from "./vault-subscription-safety"
import {
  buildProviderIdempotencyKey,
  fingerprintPaymentOperation,
} from "./payments/payment-operations"
import type {
  PaymentProviderName,
  ProviderRefundResult,
} from "./payments/provider-types"
import {
  assessProviderNeutralPartialRefund,
  assertProviderRefundResultIdentity,
  bookingCancellationRefundOperationConflict,
  normalizeProviderRefundWebhookStatus,
} from "./payments/provider-refund-safety"
import {
  assertProviderRefundWebhookPayloadIdentity,
  extractProviderRefundExactReferences,
  matchProviderRefundWebhookAttempt,
} from "./payments/provider-refund-reconciliation"
import { storeOrderRefundUpdate } from "./payments/provider-store-refund"
import { finalizeStoreOrderFullRefund } from "./payments/provider-store-order"
import { isDefinitiveProviderRefundFailure } from "./payments/provider-errors"
import { releaseSpecialOfferForFullyRefundedPayment } from "./special-offers"
import { releasePromotionForFullyRefundedPayment } from "./promotions"

export const PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION = "BOOKING_CANCELLATION" as const
export const PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING =
  "PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING" as const
export const PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK =
  "BOOKING_CONFIRMATION_ROLLBACK" as const
export const PAYMENT_REFUND_SOURCE_STRIPE_EXTERNAL = "STRIPE_EXTERNAL" as const

export const PAYMENT_REFUND_METADATA_ATTEMPT_ID = "current_refund_attempt_id" as const
export const PAYMENT_REFUND_METADATA_PAYMENT_ID = "current_payment_id" as const
export const PAYMENT_REFUND_METADATA_OPERATION_KEY = "current_refund_operation" as const
export const PAYMENT_REFUND_METADATA_SOURCE = "current_refund_source" as const
export const PAYMENT_REFUND_METADATA_BOOKING_ID = "current_booking_id" as const

const IN_FLIGHT_REFUND_STATUSES = new Set<PaymentRefundLifecycleStatus>([
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
])

type PaymentWithRefundFields = Pick<
  Payment,
  | "id"
  | "amount"
  | "currency"
  | "status"
  | "stripePaymentIntentId"
  | "stripeChargeId"
  | "stripeRefundId"
  | "stripeProcessor"
  | "stripeConnectedAccountId"
  | "refundedAmount"
  | "refundedAt"
  | "studioId"
  | "updatedAt"
>

export type PaymentRefundServiceResult = {
  attempt: PaymentRefund
  aggregate: PaymentRefundAggregate
  paymentId: string
}

export type PaymentRefundRequestInput = {
  paymentId: string
  amountMinor: number
  operationKey: string
  source: string
  reason?: string | null
  bookingId?: string | null
}

type NormalizedPaymentRefundRequestInput = {
  paymentId: string
  amountMinor: number
  operationKey: string
  source: string
  reason: string | null
  bookingId: string | null
}

export type StripeRefundWebhookResult =
  | ({ ignored: true; reason: string } & Partial<PaymentRefundServiceResult>)
  | ({ ignored: false } & PaymentRefundServiceResult)

export type PaymentRefundRequestErrorKind =
  | "DEFINITIVE_FAILURE"
  | "AMBIGUOUS_RESULT"

export class PaymentRefundRequestError extends Error {
  readonly kind: PaymentRefundRequestErrorKind
  readonly attemptId: string
  readonly retryable = true

  constructor(
    kind: PaymentRefundRequestErrorKind,
    attemptId: string,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options)
    this.name = "PaymentRefundRequestError"
    this.kind = kind
    this.attemptId = attemptId
  }
}

function requireNonEmpty(value: string | null | undefined, label: string) {
  const normalized = String(value || "").trim()
  if (!normalized) throw new StripeRefundInvariantError(`${label} is required`)
  return normalized
}

function requirePositiveMinorAmount(value: number, label = "amountMinor") {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new StripeRefundInvariantError(`${label} must be a positive integer in minor units`)
  }
  return value
}

function requirePaymentAmountMinor(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new StripeRefundInvariantError(
      "Payment amount must be a non-negative integer in Stripe minor units"
    )
  }
  return value
}

function requirePaymentCurrency(value: string | null | undefined) {
  const raw = String(value ?? "").trim()
  if (!raw) {
    throw new StripeRefundInvariantError("Payment currency is required before refunding")
  }
  const normalized = raw.toLowerCase()
  if (!/^[a-z]{3}$/.test(normalized)) {
    throw new StripeRefundInvariantError("Payment currency must be a three-letter ISO code")
  }
  return normalized
}

function normalizeOptionalText(value: string | null | undefined) {
  const normalized = String(value || "").trim()
  return normalized || null
}

function normalizePaymentRefundRequestInput(
  input: PaymentRefundRequestInput
): NormalizedPaymentRefundRequestInput {
  const normalized = {
    paymentId: requireNonEmpty(input.paymentId, "paymentId"),
    amountMinor: requirePositiveMinorAmount(input.amountMinor),
    operationKey: requireNonEmpty(input.operationKey, "operationKey"),
    source: requireNonEmpty(input.source, "source"),
    reason: normalizeOptionalText(input.reason),
    bookingId: normalizeOptionalText(input.bookingId),
  }
  if (
    normalized.source === PAYMENT_REFUND_SOURCE_LEGACY_BASELINE ||
    normalized.source === PAYMENT_REFUND_SOURCE_STRIPE_EXTERNAL
  ) {
    throw new StripeRefundInvariantError("This refund source cannot initiate Stripe requests")
  }
  return normalized
}

function stripeObjectId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id || null
}

type RefundPaymentProviderFields = Pick<
  Payment,
  | "id"
  | "amount"
  | "currency"
  | "studioId"
  | "stripePaymentIntentId"
  | "stripeChargeId"
  | "stripeProcessor"
  | "stripeConnectedAccountId"
>

type RefundLedgerScopeRow = Pick<
  PaymentRefund,
  | "paymentId"
  | "studioId"
  | "currency"
  | "stripeProcessor"
  | "stripeAccountScopeId"
>

export function assertStripePaymentIntentMatchesRefundPayment(input: {
  payment: Pick<
    Payment,
    "id" | "amount" | "currency" | "stripePaymentIntentId" | "stripeChargeId"
  >
  paymentIntent: Pick<
    Stripe.PaymentIntent,
    "id" | "amount" | "amount_received" | "currency" | "status" | "latest_charge"
  >
}) {
  const expectedPaymentIntentId = requireNonEmpty(
    input.payment.stripePaymentIntentId,
    "stripePaymentIntentId"
  )
  if (input.paymentIntent.id !== expectedPaymentIntentId) {
    throw new StripeRefundInvariantError("Stripe PaymentIntent does not match the refund payment")
  }
  if (input.paymentIntent.status !== "succeeded") {
    throw new StripeRefundInvariantError("Stripe PaymentIntent is not succeeded")
  }

  const paymentAmountMinor = requirePaymentAmountMinor(input.payment.amount)
  if (paymentAmountMinor <= 0) {
    throw new StripeRefundInvariantError("Refund payment amount must be positive")
  }
  if (
    input.paymentIntent.amount !== paymentAmountMinor ||
    input.paymentIntent.amount_received !== paymentAmountMinor
  ) {
    throw new StripeRefundInvariantError(
      "Stripe PaymentIntent amount/amount_received does not match the refund payment"
    )
  }

  const paymentCurrency = requirePaymentCurrency(input.payment.currency)
  const paymentIntentCurrency = requirePaymentCurrency(input.paymentIntent.currency)
  if (paymentIntentCurrency !== paymentCurrency) {
    throw new StripeRefundInvariantError(
      "Stripe PaymentIntent currency does not match the refund payment"
    )
  }

  const latestChargeId = stripeObjectId(input.paymentIntent.latest_charge)
  if (!latestChargeId) {
    throw new StripeRefundInvariantError("Succeeded Stripe PaymentIntent has no latest charge")
  }
  const expectedChargeId = normalizeOptionalText(input.payment.stripeChargeId)
  if (expectedChargeId && expectedChargeId !== latestChargeId) {
    throw new StripeRefundInvariantError(
      "Stripe PaymentIntent latest charge does not match the refund payment"
    )
  }

  return {
    paymentIntentId: expectedPaymentIntentId,
    chargeId: latestChargeId,
    amountMinor: paymentAmountMinor,
    currency: paymentCurrency,
  }
}

export function assertRefundLedgerRowsMatchPayment(
  payment: RefundPaymentProviderFields,
  refunds: RefundLedgerScopeRow[]
) {
  const scope = requirePinnedPaymentRefundScope(payment)
  const currency = requirePaymentCurrency(payment.currency)
  for (const refund of refunds) {
    if (
      refund.paymentId !== payment.id ||
      refund.studioId !== payment.studioId ||
      refund.currency !== currency ||
      refund.stripeProcessor !== scope.processor ||
      refund.stripeAccountScopeId !== scope.accountScopeId
    ) {
      throw new StripeRefundInvariantError(
        "Existing refund ledger scope, studio, or currency does not match its payment"
      )
    }
  }
  return { scope, currency }
}

export async function assertStripeRefundBelongsToPayment(input: {
  payment: RefundPaymentProviderFields
  refund: Pick<Stripe.Refund, "payment_intent" | "charge">
  runtime: StripeRuntime
}) {
  const paymentScope = requirePinnedPaymentRefundScope(input.payment)
  if (
    input.runtime.processor !== paymentScope.processor ||
    input.runtime.accountScopeId !== paymentScope.accountScopeId
  ) {
    throw new StripeRefundInvariantError(
      "Stripe refund runtime does not match the payment processor/account scope"
    )
  }

  const expectedPaymentIntentId = requireNonEmpty(
    input.payment.stripePaymentIntentId,
    "stripePaymentIntentId"
  )
  const expectedChargeId = normalizeOptionalText(input.payment.stripeChargeId)
  const refundPaymentIntentId = stripeObjectId(input.refund.payment_intent)
  const refundChargeId = stripeObjectId(input.refund.charge)
  if (!refundPaymentIntentId && !refundChargeId) {
    throw new StripeRefundInvariantError(
      "Stripe refund does not identify a PaymentIntent or charge"
    )
  }
  if (refundPaymentIntentId && refundPaymentIntentId !== expectedPaymentIntentId) {
    throw new StripeRefundInvariantError(
      "Stripe refund PaymentIntent does not match the refund payment"
    )
  }
  if (expectedChargeId && refundChargeId && refundChargeId !== expectedChargeId) {
    throw new StripeRefundInvariantError(
      "Stripe refund charge does not match the refund payment"
    )
  }

  if (!refundPaymentIntentId) {
    const chargeId = requireNonEmpty(refundChargeId, "Stripe refund charge")
    const charge = await input.runtime.stripe.charges.retrieve(
      chargeId,
      getStripeRequestOptions(input.runtime)
    )
    if (charge.id !== chargeId) {
      throw new StripeRefundInvariantError("Retrieved Stripe charge identity changed")
    }
    if (stripeObjectId(charge.payment_intent) !== expectedPaymentIntentId) {
      throw new StripeRefundInvariantError(
        "Stripe refund charge belongs to a different PaymentIntent"
      )
    }
    if (expectedChargeId && charge.id !== expectedChargeId) {
      throw new StripeRefundInvariantError(
        "Stripe refund charge does not match the stored payment charge"
      )
    }
  }

  return {
    paymentIntentId: expectedPaymentIntentId,
    chargeId: refundChargeId,
  }
}

async function preflightStripePaymentIntentForRefund(
  runtime: StripeRuntime,
  payment: RefundPaymentProviderFields
) {
  const paymentScope = requirePinnedPaymentRefundScope(payment)
  if (
    runtime.processor !== paymentScope.processor ||
    runtime.accountScopeId !== paymentScope.accountScopeId
  ) {
    throw new StripeRefundInvariantError(
      "Stripe refund runtime does not match the payment processor/account scope"
    )
  }
  const paymentIntentId = requireNonEmpty(
    payment.stripePaymentIntentId,
    "stripePaymentIntentId"
  )
  const paymentIntent = await runtime.stripe.paymentIntents.retrieve(
    paymentIntentId,
    getStripeRequestOptions(runtime)
  )
  return assertStripePaymentIntentMatchesRefundPayment({ payment, paymentIntent })
}

function assertDiscoveredStripeRefundMetadataMatchesAttempt(
  refund: Stripe.Refund,
  attempt: PaymentRefund
) {
  const metadata = refund.metadata || {}
  if (metadata[PAYMENT_REFUND_METADATA_ATTEMPT_ID] !== attempt.id) {
    throw new StripeRefundInvariantError(
      "Discovered Stripe refund does not identify the reserved attempt"
    )
  }
  if (
    metadata[PAYMENT_REFUND_METADATA_PAYMENT_ID] !== attempt.paymentId ||
    metadata[PAYMENT_REFUND_METADATA_OPERATION_KEY] !== attempt.operationKey ||
    metadata[PAYMENT_REFUND_METADATA_SOURCE] !== attempt.source ||
    (attempt.bookingId
      ? metadata[PAYMENT_REFUND_METADATA_BOOKING_ID] !== attempt.bookingId
      : Boolean(metadata[PAYMENT_REFUND_METADATA_BOOKING_ID]))
  ) {
    throw new StripeRefundInvariantError(
      "Discovered Stripe refund metadata conflicts with the reserved attempt"
    )
  }
}

async function findStripeRefundForReservedAttempt(input: {
  runtime: StripeRuntime
  paymentIntentId: string
  attempt: PaymentRefund
}) {
  const matches: Stripe.Refund[] = []
  let startingAfter: string | undefined
  let observedCount = 0
  for (;;) {
    const page = await input.runtime.stripe.refunds.list(
      {
        payment_intent: requireNonEmpty(input.paymentIntentId, "paymentIntentId"),
        limit: 100,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      },
      getStripeRequestOptions(input.runtime)
    )
    observedCount += page.data.length
    for (const refund of page.data) {
      if (refund.metadata?.[PAYMENT_REFUND_METADATA_ATTEMPT_ID] === input.attempt.id) {
        assertDiscoveredStripeRefundMetadataMatchesAttempt(refund, input.attempt)
        matches.push(refund)
      }
    }
    if (!page.has_more) break
    const lastRefundId = page.data.at(-1)?.id
    if (!lastRefundId || observedCount >= 10_000) {
      throw new StripeRefundInvariantError(
        "Stripe PaymentIntent refund listing could not be paginated safely"
      )
    }
    startingAfter = lastRefundId
  }

  if (matches.length > 1) {
    throw new StripeRefundInvariantError(
      "Multiple Stripe refunds identify the same reserved refund attempt"
    )
  }
  return matches[0] || null
}

function stripeErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "Unknown Stripe refund error"
  return message.slice(0, 1_000)
}

/**
 * A concrete non-retryable 4xx response means Stripe rejected the request before
 * creating a refund. Transport failures, rate limits, idempotency conflicts and
 * 5xx responses remain ambiguous and must reuse the same idempotency key.
 */
export function isDefinitiveStripeRefundRequestFailure(error: unknown) {
  if (!error || typeof error !== "object") return false
  const candidate = error as {
    statusCode?: unknown
    type?: unknown
  }
  const statusCode = Number(candidate.statusCode)
  if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode >= 500) return false
  if (statusCode === 408 || statusCode === 409 || statusCode === 429) return false
  if (
    candidate.type === "StripeAPIError" ||
    candidate.type === "StripeConnectionError" ||
    candidate.type === "StripeIdempotencyError"
  ) {
    return false
  }
  return true
}

async function lockPayment(tx: Prisma.TransactionClient, paymentId: string) {
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
  )
}

export function legacyCompatibilityAmountMinor(payment: PaymentWithRefundFields) {
  const paymentAmountMinor = requirePaymentAmountMinor(payment.amount)
  const currency = requirePaymentCurrency(payment.currency)
  const raw = payment.refundedAmount === null ? 0 : Number(payment.refundedAmount)

  if (!Number.isFinite(raw) || raw < 0) {
    throw new StripeRefundInvariantError("Legacy refundedAmount is invalid")
  }

  // A REFUNDED status is conservative evidence that the whole charge was
  // returned. Never reopen capacity from a smaller or mixed-unit legacy field;
  // only an authoritative Stripe charge listing may replace this baseline.
  if (payment.status === "REFUNDED") return paymentAmountMinor

  if (raw === 0) {
    if (payment.status === "PARTIALLY_REFUNDED") {
      throw new StripeRefundInvariantError(
        "Legacy partial refund has no reliable amount; reconcile it from Stripe before refunding again"
      )
    }
    return 0
  }

  // Current application writes this compatibility field in major units. A few
  // historic import paths wrote minor units, so only use that interpretation
  // when the major-unit interpretation is impossible for the payment.
  const asMajorUnits = toMinorCurrencyAmount(raw, currency)
  if (asMajorUnits <= paymentAmountMinor) return asMajorUnits
  if (Number.isSafeInteger(raw) && raw <= paymentAmountMinor) return raw

  // Fail closed if legacy evidence exceeds the charge rather than opening
  // capacity for an accidental second refund.
  return paymentAmountMinor
}

/**
 * A recurring agreement can be created now but start at the next billing date.
 * Cancelling it before that date must not manufacture an effective-until value
 * that predates effective-from; the database deliberately rejects that shape.
 */
export function providerAgreementRefundEffectiveUntil(
  effectiveFrom: Date | null,
  refundedAt: Date
) {
  return !effectiveFrom || refundedAt.getTime() > effectiveFrom.getTime()
    ? refundedAt
    : null
}

async function ensureLegacyRefundBaseline(
  tx: Prisma.TransactionClient,
  payment: PaymentWithRefundFields,
  refunds: PaymentRefund[]
) {
  if (refunds.some((refund) => refund.source === PAYMENT_REFUND_SOURCE_LEGACY_BASELINE)) {
    return refunds
  }

  const compatibilityAmountMinor = legacyCompatibilityAmountMinor(payment)
  if (compatibilityAmountMinor <= 0) return refunds

  const knownSucceededMinor = refunds
    .filter((refund) => refund.status === "SUCCEEDED")
    .reduce((sum, refund) => sum + refund.amountMinor, 0)
  const gapMinor = Math.max(0, compatibilityAmountMinor - knownSucceededMinor)
  if (gapMinor <= 0) return refunds

  const scope = requirePinnedPaymentRefundScope(payment)
  const baseline = await tx.paymentRefund.create({
    data: {
      paymentId: payment.id,
      studioId: payment.studioId,
      bookingId: null,
      operationKey: LEGACY_PAYMENT_REFUND_BASELINE_OPERATION_KEY,
      attemptNumber: 1,
      stripeIdempotencyKey: `legacy-refund-baseline:${payment.id}`,
      stripeRefundId: null,
      stripeProcessor: scope.processor,
      stripeAccountScopeId: scope.accountScopeId,
      amountMinor: gapMinor,
      currency: requirePaymentCurrency(payment.currency),
      source: PAYMENT_REFUND_SOURCE_LEGACY_BASELINE,
      reason: "Preserved from the pre-ledger Payment.refundedAmount field",
      status: "SUCCEEDED",
      requestedAt: payment.refundedAt || payment.updatedAt,
      completedAt: payment.refundedAt || payment.updatedAt,
    },
  })
  return [...refunds, baseline]
}

function deriveRefundAggregateForPayment(
  payment: PaymentWithRefundFields,
  refunds: PaymentRefund[],
  options: { excludeLegacyBaseline?: boolean } = {}
) {
  const providerPayment = payment as PaymentWithRefundFields & {
    provider?: string | null
    providerAccountId?: string | null
  }
  if (providerPayment.provider && providerPayment.providerAccountId) {
    const currency = requirePaymentCurrency(payment.currency)
    for (const refund of refunds) {
      if (
        refund.paymentId !== payment.id ||
        refund.studioId !== payment.studioId ||
        refund.currency !== currency ||
        refund.provider !== providerPayment.provider ||
        refund.providerAccountId !== providerPayment.providerAccountId
      ) {
        throw new StripeRefundInvariantError(
          "Provider refund ledger scope, studio, or currency does not match its payment"
        )
      }
    }
  } else {
    assertRefundLedgerRowsMatchPayment(payment, refunds)
  }
  const aggregateRows = options.excludeLegacyBaseline
    ? refunds.filter((refund) => refund.source !== PAYMENT_REFUND_SOURCE_LEGACY_BASELINE)
    : refunds
  return derivePaymentRefundAggregate(
    requirePaymentAmountMinor(payment.amount),
    aggregateRows.map((refund) => ({
      operationKey: refund.operationKey,
      attemptNumber: refund.attemptNumber,
      amountMinor: refund.amountMinor,
      status: refund.status,
    }))
  )
}

async function recomputePaymentRefundCompatibility(
  tx: Prisma.TransactionClient,
  paymentId: string
) {
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    include: {
      studio: {
        select: { locationScopedCreditsEnabled: true },
      },
      membershipArrangement: {
        select: { id: true, resultPlanId: true },
      },
    },
  })
  if (!payment) throw new StripeRefundInvariantError("Payment disappeared during refund reconciliation")

  const refunds = await tx.paymentRefund.findMany({
    where: { paymentId },
    orderBy: [{ completedAt: "asc" }, { requestedAt: "asc" }, { id: "asc" }],
  })
  const aggregate = deriveRefundAggregateForPayment(payment, refunds)
  if (aggregate.overCommittedAmountMinor > 0) {
    throw new StripeRefundInvariantError("Refund ledger exceeds the payment amount")
  }

  const succeeded = refunds.filter((refund) => refund.status === "SUCCEEDED")
  const latestSucceeded = [...succeeded]
    .filter((refund) => refund.stripeRefundId)
    .sort((a, b) => {
      const aTime = (a.completedAt || a.updatedAt).getTime()
      const bTime = (b.completedAt || b.updatedAt).getTime()
      return bTime - aTime || b.attemptNumber - a.attemptNumber
    })[0]
  const latestCompletedAt = succeeded.reduce<Date | null>((latest, refund) => {
    const completedAt = refund.completedAt
    if (!completedAt || (latest && completedAt <= latest)) return latest
    return completedAt
  }, null)

  const nextStatus =
    aggregate.succeededAmountMinor > 0 ? aggregate.paymentStatus : payment.status

  const storeRefundUpdate = storeOrderRefundUpdate(aggregate.paymentStatus)
  if (storeRefundUpdate) {
    await finalizeStoreOrderFullRefund(tx, {
      paymentId: payment.id,
      paymentStatus: "REFUNDED",
    })
  }

  // A fully returned purchase cannot continue supplying spendable pack or
  // membership credits. Revoke unused linked credits in the same locked
  // transaction as the Payment status update. This is intentionally limited
  // to full refunds; partial-refund benefit allocation requires an explicit
  // business decision and must not be guessed here.
  if (aggregate.paymentStatus === "REFUNDED") {
    await revokeUnusedCreditsForFullyRefundedPayment(tx, {
      studio: payment.studio,
      studioId: payment.studioId,
      paymentId: payment.id,
      source: "payment_refund_service",
    })
    await revokeVaultAccessForFullyRefundedPayment(tx, payment.id)
    await releasePromotionForFullyRefundedPayment(tx, payment.id)
    await releaseSpecialOfferForFullyRefundedPayment(tx, payment.id)
    if (payment.membershipArrangement?.resultPlanId) {
      const refundedAt = latestCompletedAt || new Date()
      const agreements = await tx.providerBillingAgreement.findMany({
        where: {
          clientBookingPlanId: payment.membershipArrangement.resultPlanId,
          status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] },
        },
        select: {
          id: true,
          effectiveFrom: true,
        },
      })
      for (const agreement of agreements) {
        await tx.providerBillingAgreement.updateMany({
          where: {
            id: agreement.id,
            clientBookingPlanId: payment.membershipArrangement.resultPlanId,
            status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] },
          },
          data: {
            status: "CANCELED",
            effectiveUntil: providerAgreementRefundEffectiveUntil(
              agreement.effectiveFrom,
              refundedAt
            ),
            cancelAtPeriodEnd: false,
            canceledAt: refundedAt,
          },
        })
      }
      await tx.clientBookingPlan.updateMany({
        where: {
          id: payment.membershipArrangement.resultPlanId,
          studioId: payment.studioId,
          kind: "MEMBERSHIP",
        },
        data: {
          status: "cancelled",
          autoRenew: false,
          nextChargeAt: null,
          cancelledAt: refundedAt,
          billingFailureMessage: null,
        },
      })
    }
    await tx.giftPurchase.updateMany({
      where: { paymentId: payment.id, status: { not: "REFUNDED" } },
      data: { status: "REFUNDED" },
    })
  }

  await tx.payment.update({
    where: { id: payment.id },
    data: {
      status: nextStatus,
      refundedAmount:
        aggregate.succeededAmountMinor > 0
          ? toMajorCurrencyAmount(aggregate.succeededAmountMinor, payment.currency)
          : null,
      refundedAt: latestCompletedAt,
      stripeRefundId: latestSucceeded?.stripeRefundId || payment.stripeRefundId,
    },
  })

  return aggregate
}

/**
 * Close the small race where a pack or membership plan is linked immediately
 * after Stripe's refund webhook has already revoked the payment's grant. Plan
 * creation calls this once linking is complete; the regular refund reconciler
 * remains the primary path.
 */
export async function reconcileFullyRefundedPaymentCreditEntitlements(
  paymentId: string
) {
  const result = await db.$transaction(async (tx) => {
    await lockPayment(tx, paymentId)
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        studio: {
          select: { locationScopedCreditsEnabled: true },
        },
      },
    })
    if (!payment) {
      throw new StripeRefundInvariantError(
        "Payment disappeared during credit-entitlement reconciliation"
      )
    }
    if (payment.status !== "REFUNDED") {
      return {
        ignored: true as const,
        reason: "Payment is not fully refunded",
        revokedCredits: 0,
        revokedGrants: 0,
      }
    }

    const revoked = await revokeUnusedCreditsForFullyRefundedPayment(tx, {
      studio: payment.studio,
      studioId: payment.studioId,
      paymentId: payment.id,
      source: "post_plan_link_refund_reconciliation",
    })
    const revokedVault = await revokeVaultAccessForFullyRefundedPayment(tx, payment.id)
    return { ignored: false as const, ...revoked, ...revokedVault }
  })
  if (!result.ignored) {
    await finalizeFullyRefundedMembershipLifecycleForPayment(paymentId)
  }
  return result
}

type PaymentBackedPlanSyncResult<T extends { id: string }> =
  | { kind: "SYNCED"; plan: T }
  | { kind: "ALREADY_SYNCED"; planId: string }
  | {
      kind: "SKIPPED"
      plan: null
      reason: "PAYMENT_FULLY_REFUNDED" | "PAYMENT_REFUND_IN_PROGRESS" | "PAYMENT_NOT_SETTLED"
    }

type PaymentBackedPlanSyncInput<T extends { id: string }> = {
  paymentId: string
  creditGrantId: string
  expectedGrant: {
    kind: "PACK" | "MEMBERSHIP"
    title: string
    locationId: string | null
    bookingId: string
  }
  syncPlan: (tx: Prisma.TransactionClient) => Promise<T>
}

export async function syncPaymentBackedClientPlanInTransaction<T extends { id: string }>(
  tx: Prisma.TransactionClient,
  input: PaymentBackedPlanSyncInput<T>
): Promise<PaymentBackedPlanSyncResult<T>> {
  await lockPayment(tx, input.paymentId)
  const payment = await tx.payment.findUnique({
    where: { id: input.paymentId },
    include: {
      studio: {
        select: { locationScopedCreditsEnabled: true },
      },
    },
  })
  if (!payment) {
    throw new StripeRefundInvariantError(
      "Payment disappeared during client-plan synchronization"
    )
  }

  const refunds = await tx.paymentRefund.findMany({
    where: { paymentId: payment.id },
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
  })
  const aggregate = deriveRefundAggregateForPayment(payment, refunds)
  const fullyRefunded =
    payment.status === "REFUNDED" || aggregate.paymentStatus === "REFUNDED"

  if (fullyRefunded) {
    await revokeUnusedCreditsForFullyRefundedPayment(tx, {
      studio: payment.studio,
      studioId: payment.studioId,
      paymentId: payment.id,
      source: "payment_backed_plan_sync",
    })
    return {
      kind: "SKIPPED" as const,
      plan: null,
      reason: "PAYMENT_FULLY_REFUNDED" as const,
    }
  }

  // Do not start future billing while a refund is committed or unresolved.
  // A failed/cancelled refund is safe to ignore; every other lifecycle state
  // means Stripe may already have returned some or all of the charge.
  const hasBlockingRefund = refunds.some(
    (refund) => refund.status !== "FAILED" && refund.status !== "CANCELED"
  )
  if (hasBlockingRefund) {
    return {
      kind: "SKIPPED" as const,
      plan: null,
      reason: "PAYMENT_REFUND_IN_PROGRESS" as const,
    }
  }

  if (payment.status !== "SUCCEEDED" && payment.status !== "PARTIALLY_REFUNDED") {
    return {
      kind: "SKIPPED" as const,
      plan: null,
      reason: "PAYMENT_NOT_SETTLED" as const,
    }
  }

  // Preserve the shared lifecycle lock order: Payment -> Grant -> Plan. A
  // concurrent booking may spend this grant and then update plan usage, so
  // taking the grant lock before the plan callback also avoids Plan -> Grant
  // lock inversion.
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE id = ${input.creditGrantId} FOR UPDATE`
  )
  const eligibleGrant = await tx.clientCreditGrant.findFirst({
    where: {
      id: input.creditGrantId,
      paymentId: payment.id,
      studioId: payment.studioId,
      clientId: payment.clientId,
      kind: input.expectedGrant.kind,
      title: input.expectedGrant.title,
      locationId: input.expectedGrant.locationId,
      status: { in: ["ACTIVE", "USED"] },
      ledger: {
        some: {
          bookingId: input.expectedGrant.bookingId,
          paymentId: payment.id,
          studioId: payment.studioId,
          clientId: payment.clientId,
        },
      },
    },
    select: { id: true, clientBookingPlanId: true },
  })
  if (!eligibleGrant) {
    throw new StripeRefundInvariantError(
      "Payment-backed plan credit grant is missing or no longer eligible"
    )
  }

  // The grant-to-plan link is the durable idempotency marker. In particular,
  // a cancelled plan must stay cancelled: replaying the original payment may
  // recover an interrupted null link, but must never upsert a replacement for
  // a plan the client or studio intentionally stopped.
  if (eligibleGrant.clientBookingPlanId) {
    return {
      kind: "ALREADY_SYNCED" as const,
      planId: eligibleGrant.clientBookingPlanId,
    }
  }

  const plan = await input.syncPlan(tx)
  const grantLink = await tx.clientCreditGrant.updateMany({
    where: {
      id: input.creditGrantId,
      paymentId: payment.id,
      studioId: payment.studioId,
      clientId: payment.clientId,
      kind: input.expectedGrant.kind,
      title: input.expectedGrant.title,
      locationId: input.expectedGrant.locationId,
      status: { in: ["ACTIVE", "USED"] },
      ledger: {
        some: {
          bookingId: input.expectedGrant.bookingId,
          paymentId: payment.id,
          studioId: payment.studioId,
          clientId: payment.clientId,
        },
      },
    },
    data: { clientBookingPlanId: plan.id },
  })
  if (grantLink.count !== 1) {
    throw new StripeRefundInvariantError(
      "Payment-backed plan credit grant could not be linked"
    )
  }

  const ledgerLink = await tx.clientCreditLedger.updateMany({
    where: {
      clientCreditGrantId: input.creditGrantId,
      paymentId: payment.id,
      studioId: payment.studioId,
      clientId: payment.clientId,
    },
    data: { clientBookingPlanId: plan.id },
  })
  if (ledgerLink.count < 1) {
    throw new StripeRefundInvariantError(
      "Payment-backed plan credit ledger is missing"
    )
  }

  return { kind: "SYNCED" as const, plan }
}

/**
 * Create or update a payment-backed client plan under the same Payment lock
 * that links its credit grant. Refund reservation also takes this lock, so a
 * refund either becomes visible before plan activation (and activation is
 * skipped) or runs after the plan is linked (and revokes it normally).
 *
 * The callback must use the supplied transaction. If plan synchronization
 * fails, the transaction rolls back and cannot leave a newly active plan
 * detached from the payment that was meant to fund it.
 */
export async function syncPaymentBackedClientPlan<T extends { id: string }>(
  input: PaymentBackedPlanSyncInput<T>
): Promise<PaymentBackedPlanSyncResult<T>> {
  const result = await db.$transaction(
    (tx) => syncPaymentBackedClientPlanInTransaction(tx, input),
    {
      maxWait: 10_000,
      timeout: 30_000,
    }
  )

  if (result.kind === "SKIPPED" && result.reason === "PAYMENT_FULLY_REFUNDED") {
    await finalizeFullyRefundedMembershipLifecycleForPayment(input.paymentId)
  }
  return result
}

function assertExistingOperationMatches(
  attempt: PaymentRefund,
  input: {
    amountMinor: number
    source: string
    bookingId: string | null
    studioId: string
    reason: string | null
  }
) {
  if (
    attempt.amountMinor !== input.amountMinor ||
    attempt.source !== input.source ||
    attempt.bookingId !== input.bookingId ||
    attempt.studioId !== input.studioId ||
    attempt.reason !== input.reason
  ) {
    throw new StripeRefundInvariantError(
      "Refund operation was replayed with different amount, source, reason, booking, or studio"
    )
  }
}

async function reserveProviderNeutralRefundAttemptCore(
  tx: Prisma.TransactionClient,
  input: NormalizedPaymentRefundRequestInput,
  payment: Payment
) {
  if (
    !payment.provider ||
    !payment.providerAccountId ||
    !payment.providerTransactionId
  ) {
    throw new StripeRefundInvariantError(
      "Provider-neutral payment identity is incomplete"
    )
  }
  const paymentAmountMinor = requirePaymentAmountMinor(
    payment.amountMinor ?? payment.amount
  )
  const currency = requirePaymentCurrency(payment.currency)
  if (input.amountMinor > paymentAmountMinor) {
    throw new StripeRefundInvariantError("Refund amount exceeds the payment amount")
  }
  if (input.source === PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION && !input.bookingId) {
    throw new StripeRefundInvariantError("Booking cancellation refunds require a bookingId")
  }
  let bookingCashAllocationMinor: number | null = null
  if (input.bookingId) {
    const booking = await tx.booking.findUnique({
      where: { id: input.bookingId },
      select: {
        id: true,
        paymentId: true,
        studioId: true,
        cashPaidAmountMinor: true,
      },
    })
    if (
      !booking ||
      booking.paymentId !== payment.id ||
      booking.studioId !== payment.studioId
    ) {
      throw new StripeRefundInvariantError(
        "Refund booking does not belong to the payment and studio"
      )
    }
    bookingCashAllocationMinor = booking.cashPaidAmountMinor
  }

  const refunds = await tx.paymentRefund.findMany({
    where: { paymentId: payment.id },
    orderBy: [{ attemptNumber: "asc" }, { createdAt: "asc" }],
  })
  for (const refund of refunds) {
    if (
      refund.provider !== payment.provider ||
      refund.providerAccountId !== payment.providerAccountId ||
      refund.currency !== currency ||
      refund.studioId !== payment.studioId
    ) {
      throw new StripeRefundInvariantError(
        "Provider refund ledger scope, studio, or currency does not match its payment"
      )
    }
  }
  if (
    bookingCancellationRefundOperationConflict({
      source: input.source,
      bookingId: input.bookingId,
      operationKey: input.operationKey,
      priorAttempts: refunds,
    })
  ) {
    throw new StripeRefundInvariantError(
      "The booking cancellation refund policy was already fixed by its first attempt"
    )
  }
  const operationAttempts = refunds.filter(
    (refund) => refund.operationKey === input.operationKey
  )
  for (const priorAttempt of operationAttempts) {
    assertExistingOperationMatches(priorAttempt, {
      ...input,
      studioId: payment.studioId,
    })
  }
  const succeeded = operationAttempts.find(
    (refund) => refund.status === "SUCCEEDED"
  )
  if (succeeded) {
    const aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
    return {
      disposition: "EXISTING" as const,
      payment,
      attempt: succeeded,
      aggregate,
    }
  }
  const inFlight = [...operationAttempts]
    .reverse()
    .find((refund) => IN_FLIGHT_REFUND_STATUSES.has(refund.status))
  if (inFlight) {
    const aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
    return {
      disposition: "IN_FLIGHT" as const,
      payment,
      attempt: inFlight,
      aggregate,
    }
  }
  const aggregate = derivePaymentRefundAggregate(
    paymentAmountMinor,
    refunds.map((refund) => ({
      operationKey: refund.operationKey,
      attemptNumber: refund.attemptNumber,
      amountMinor: refund.amountMinor,
      status: refund.status,
    }))
  )
  assertPaymentRefundCapacity(aggregate, input.amountMinor)
  const isPartialAfterRequest =
    aggregate.succeededAmountMinor +
      aggregate.inFlightAmountMinor +
      input.amountMinor <
    paymentAmountMinor
  const linkedCreditGrants = isPartialAfterRequest
    ? await tx.clientCreditGrant.count({
      where: {
        paymentId: payment.id,
        status: { in: ["ACTIVE", "USED", "EXPIRED"] },
      },
    })
    : 0
  const entitlementDecision = assessProviderNeutralPartialRefund({
    paymentAmountMinor,
    succeededAmountMinor: aggregate.succeededAmountMinor,
    inFlightAmountMinor: aggregate.inFlightAmountMinor,
    requestedAmountMinor: input.amountMinor,
    linkedCreditGrantCount: linkedCreditGrants,
    bookingId: input.bookingId,
    bookingCashAllocationMinor,
  })
  if (!entitlementDecision.allowed) {
    throw new StripeRefundInvariantError(
      entitlementDecision.reason === "CREDIT_ENTITLEMENT_ALLOCATION_REQUIRED"
        ? "Partial refunds of credit-bearing payments require an explicit booking cash allocation or manual entitlement review"
        : "Partial booking refund does not match its immutable cash allocation"
    )
  }

  const credential = await tx.paymentProviderCredentialVersion.findFirst({
    where: {
      providerAccountId: payment.providerAccountId,
      status: "ACTIVE",
      validFrom: { lte: new Date() },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    orderBy: { version: "desc" },
    select: { id: true },
  })
  if (!credential) {
    throw new StripeRefundInvariantError(
      "Original provider account credential is unavailable for refund"
    )
  }
  const attemptNumber =
    operationAttempts.reduce(
      (maximum, attempt) => Math.max(maximum, attempt.attemptNumber),
      0
    ) + 1
  const providerOperationKey = `refund:${payment.id}:${input.operationKey}:${attemptNumber}`
  const providerIdempotencyKey = buildProviderIdempotencyKey(providerOperationKey)
  const requestFingerprint = fingerprintPaymentOperation({
    paymentId: payment.id,
    providerAccountId: payment.providerAccountId,
    providerTransactionId: payment.providerTransactionId,
    amountMinor: input.amountMinor,
    currency,
    operationKey: input.operationKey,
    attemptNumber,
  })
  const attempt = await tx.paymentRefund.create({
    data: {
      paymentId: payment.id,
      studioId: payment.studioId,
      bookingId: input.bookingId,
      operationKey: input.operationKey,
      attemptNumber,
      // Legacy columns remain required during the additive migration. These
      // values are local compatibility keys and never select a Stripe runtime.
      stripeIdempotencyKey: `provider:${providerIdempotencyKey}`,
      stripeProcessor: "PROVIDER_NEUTRAL",
      stripeAccountScopeId: payment.providerAccountId,
      provider: payment.provider,
      providerAccountId: payment.providerAccountId,
      providerIdempotencyKey,
      amountMinor: input.amountMinor,
      currency,
      source: input.source,
      reason: input.reason,
      status: "REQUESTING",
    },
  })
  await tx.paymentOperation.create({
    data: {
      providerAccountId: payment.providerAccountId,
      credentialVersionId: credential.id,
      studioId: payment.studioId,
      refundId: attempt.id,
      operationKey: providerOperationKey,
      type: "CREATE_REFUND",
      status: "RESERVED",
      requestFingerprint,
      idempotencyKey: providerIdempotencyKey,
      amountMinor: input.amountMinor,
      currency,
      requestMetadata: {
        paymentId: payment.id,
        bookingId: input.bookingId,
        source: input.source,
      },
    },
  })
  const nextAggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
  return {
    disposition: "CREATE" as const,
    payment,
    attempt,
    aggregate: nextAggregate,
  }
}

async function reservePaymentRefundAttemptCore(
  tx: Prisma.TransactionClient,
  input: NormalizedPaymentRefundRequestInput
) {
    await lockPayment(tx, input.paymentId)
    const payment = await tx.payment.findUnique({ where: { id: input.paymentId } })
    if (!payment) throw new StripeRefundInvariantError("Payment not found")

    if (payment.provider && payment.providerAccountId) {
      return reserveProviderNeutralRefundAttemptCore(tx, input, payment)
    }

    const paymentAmountMinor = requirePaymentAmountMinor(payment.amount)
    const currency = requirePaymentCurrency(payment.currency)
    const scope = requirePinnedPaymentRefundScope(payment)
    if (!payment.stripePaymentIntentId) {
      throw new StripeRefundInvariantError("Payment does not have a Stripe PaymentIntent")
    }
    if (input.amountMinor > paymentAmountMinor) {
      throw new StripeRefundInvariantError("Refund amount exceeds the payment amount")
    }

    if (input.source === PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION && !input.bookingId) {
      throw new StripeRefundInvariantError("Booking cancellation refunds require a bookingId")
    }
    if (input.bookingId) {
      const booking = await tx.booking.findUnique({
        where: { id: input.bookingId },
        select: { id: true, paymentId: true, studioId: true },
      })
      if (
        !booking ||
        booking.paymentId !== payment.id ||
        booking.studioId !== payment.studioId
      ) {
        throw new StripeRefundInvariantError(
          "Refund booking does not belong to the payment and studio"
        )
      }
    }

    let refunds = await tx.paymentRefund.findMany({
      where: { paymentId: payment.id },
      orderBy: [{ attemptNumber: "asc" }, { createdAt: "asc" }],
    })
    refunds = await ensureLegacyRefundBaseline(tx, payment, refunds)
    assertRefundLedgerRowsMatchPayment(payment, refunds)

    if (
      bookingCancellationRefundOperationConflict({
        source: input.source,
        bookingId: input.bookingId,
        operationKey: input.operationKey,
        priorAttempts: refunds,
      })
    ) {
      throw new StripeRefundInvariantError(
        "The booking cancellation refund policy was already fixed by its first attempt"
      )
    }

    const operationAttempts = refunds.filter(
      (refund) => refund.operationKey === input.operationKey
    )
    for (const priorAttempt of operationAttempts) {
      assertExistingOperationMatches(priorAttempt, {
        ...input,
        studioId: payment.studioId,
      })
    }
    const succeeded = operationAttempts.find((refund) => refund.status === "SUCCEEDED")
    if (succeeded) {
      const aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
      return { disposition: "EXISTING" as const, payment, attempt: succeeded, aggregate }
    }

    const inFlight = [...operationAttempts]
      .reverse()
      .find((refund) => IN_FLIGHT_REFUND_STATUSES.has(refund.status))
    if (inFlight) {
      const aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
      return { disposition: "IN_FLIGHT" as const, payment, attempt: inFlight, aggregate }
    }

    const aggregate = derivePaymentRefundAggregate(
      paymentAmountMinor,
      refunds.map((refund) => ({
        operationKey: refund.operationKey,
        attemptNumber: refund.attemptNumber,
        amountMinor: refund.amountMinor,
        status: refund.status,
      }))
    )
    assertPaymentRefundCapacity(aggregate, input.amountMinor)

    const attemptNumber =
      operationAttempts.reduce((maximum, attempt) => Math.max(maximum, attempt.attemptNumber), 0) + 1
    const stripeIdempotencyKey = buildStripeRefundIdempotencyKey(
      payment.id,
      input.operationKey,
      attemptNumber
    )
    const attempt = await tx.paymentRefund.create({
      data: {
        paymentId: payment.id,
        studioId: payment.studioId,
        bookingId: input.bookingId,
        operationKey: input.operationKey,
        attemptNumber,
        stripeIdempotencyKey,
        stripeProcessor: scope.processor,
        stripeAccountScopeId: scope.accountScopeId,
        amountMinor: input.amountMinor,
        currency,
        source: input.source,
        reason: input.reason,
        status: "REQUESTING",
      },
    })
    const nextAggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
  return { disposition: "CREATE" as const, payment, attempt, aggregate: nextAggregate }
}

/** Reserve a logical refund while the caller's payment/booking transaction is open. */
export async function reservePaymentRefundAttempt(
  tx: Prisma.TransactionClient,
  input: PaymentRefundRequestInput
) {
  return reservePaymentRefundAttemptCore(tx, normalizePaymentRefundRequestInput(input))
}

function shouldApplyStripeLifecycleSnapshot(
  attempt: PaymentRefund,
  nextStatus: PaymentRefundLifecycleStatus,
  eventId: string | null,
  eventCreatedAt: Date | null
) {
  if (eventId && attempt.lastStripeEventId === eventId) return false
  if (isTerminalPaymentRefundStatus(attempt.status)) return false

  const incomingIsTerminal = isTerminalPaymentRefundStatus(nextStatus)
  if (
    !incomingIsTerminal &&
    eventCreatedAt &&
    attempt.lastStripeEventCreatedAt &&
    eventCreatedAt <= attempt.lastStripeEventCreatedAt
  ) {
    return false
  }
  return true
}

async function reconcileExactPaymentRefundAttempt(input: {
  attemptId: string
  refund: Stripe.Refund
  processor: StripeProcessor
  accountScopeId: string
  eventId?: string | null
  eventCreatedAt?: Date | null
  eventType?: string | null
  deferPaymentCompatibility?: boolean
}) {
  const initial = await db.paymentRefund.findUnique({ where: { id: input.attemptId } })
  if (!initial) throw new StripeRefundInvariantError("Refund attempt not found")
  const initialPayment = await db.payment.findUnique({ where: { id: initial.paymentId } })
  if (!initialPayment) throw new StripeRefundInvariantError("Refund payment not found")

  const runtime = getStripeRuntime(input.processor, input.accountScopeId)
  const providerIdentity = await assertStripeRefundBelongsToPayment({
    payment: initialPayment,
    refund: input.refund,
    runtime,
  })

  const completedAt = input.eventCreatedAt || new Date()
  const snapshot = snapshotStripeRefundLifecycle(input.refund, completedAt)
  if (input.eventType === "refund.failed" && snapshot.status !== "FAILED") {
    snapshot.status = "FAILED"
    snapshot.failureReason = snapshot.failureReason || "Stripe emitted refund.failed"
    snapshot.pendingReason = null
    snapshot.completedAt = completedAt
  }

  const result = await db.$transaction(async (tx) => {
    await lockPayment(tx, initial.paymentId)
    const attempt = await tx.paymentRefund.findUnique({ where: { id: input.attemptId } })
    if (!attempt) throw new StripeRefundInvariantError("Refund attempt disappeared")
    const payment = await tx.payment.findUnique({ where: { id: attempt.paymentId } })
    if (!payment) throw new StripeRefundInvariantError("Refund payment disappeared")

    const paymentScope = requirePinnedPaymentRefundScope(payment)
    if (
      attempt.stripeProcessor !== input.processor ||
      attempt.stripeAccountScopeId !== input.accountScopeId ||
      paymentScope.processor !== input.processor ||
      paymentScope.accountScopeId !== input.accountScopeId
    ) {
      throw new StripeRefundInvariantError(
        "Refund webhook processor/account scope does not match its payment"
      )
    }
    if (payment.stripePaymentIntentId !== providerIdentity.paymentIntentId) {
      throw new StripeRefundInvariantError(
        "Refund provider identity no longer matches the payment PaymentIntent"
      )
    }
    if (
      payment.stripeChargeId &&
      providerIdentity.chargeId &&
      payment.stripeChargeId !== providerIdentity.chargeId
    ) {
      throw new StripeRefundInvariantError(
        "Refund provider identity no longer matches the payment charge"
      )
    }
    if (attempt.source === PAYMENT_REFUND_SOURCE_LEGACY_BASELINE) {
      throw new StripeRefundInvariantError("Legacy baseline rows cannot own a Stripe refund")
    }
    if (attempt.stripeRefundId && attempt.stripeRefundId !== snapshot.stripeRefundId) {
      throw new StripeRefundInvariantError("Refund attempt is already pinned to another Stripe refund")
    }
    if (attempt.amountMinor !== snapshot.amountMinor) {
      throw new StripeRefundInvariantError("Stripe refund amount does not match the reserved attempt")
    }
    if (attempt.currency !== snapshot.currency || requirePaymentCurrency(payment.currency) !== snapshot.currency) {
      throw new StripeRefundInvariantError("Stripe refund currency does not match the payment")
    }

    let reconciledAttempt = attempt
    const nextStatus = resolvePaymentRefundStatusTransition(attempt.status, snapshot.status)
    if (
      shouldApplyStripeLifecycleSnapshot(
        attempt,
        nextStatus,
        input.eventId || null,
        input.eventCreatedAt || null
      )
    ) {
      reconciledAttempt = await tx.paymentRefund.update({
        where: { id: attempt.id },
        data: {
          stripeRefundId: snapshot.stripeRefundId,
          status: nextStatus,
          pendingReason: nextStatus === "PENDING" ? snapshot.pendingReason : null,
          failureReason: nextStatus === "FAILED" ? snapshot.failureReason || "unknown" : null,
          completedAt: isTerminalPaymentRefundStatus(nextStatus)
            ? snapshot.completedAt || completedAt
            : null,
          lastStripeEventId: input.eventId || attempt.lastStripeEventId,
          lastStripeEventCreatedAt:
            input.eventCreatedAt || attempt.lastStripeEventCreatedAt,
        },
      })
    }

    let aggregate: PaymentRefundAggregate
    if (input.deferPaymentCompatibility) {
      const refundRows = await tx.paymentRefund.findMany({ where: { paymentId: payment.id } })
      aggregate = deriveRefundAggregateForPayment(payment, refundRows, {
        excludeLegacyBaseline: true,
      })
      if (aggregate.overCommittedAmountMinor > 0) {
        throw new StripeRefundInvariantError(
          "Authoritative Stripe refund rows exceed the payment amount"
        )
      }
    } else {
      aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
    }
    return { attempt: reconciledAttempt, aggregate, paymentId: payment.id }
  })
  if (!input.deferPaymentCompatibility && result.aggregate.paymentStatus === "REFUNDED") {
    await finalizeFullyRefundedMembershipLifecycleForPayment(result.paymentId)
  }
  return result
}

async function recordStripeRefundRequestError(
  attempt: PaymentRefund,
  error: unknown,
  definitive: boolean
) {
  const details = stripeErrorMessage(error)
  await db.$transaction(async (tx) => {
    await lockPayment(tx, attempt.paymentId)
    const current = await tx.paymentRefund.findUnique({ where: { id: attempt.id } })
    if (
      !current ||
      isTerminalPaymentRefundStatus(current.status) ||
      current.status !== attempt.status
    ) {
      return
    }

    await tx.paymentRefund.update({
      where: { id: current.id },
      data: definitive
        ? {
            status: "FAILED",
            pendingReason: null,
            failureReason: details,
            completedAt: new Date(),
          }
        : {
            pendingReason: "ambiguous_transport_result",
            failureReason: details,
            completedAt: null,
          },
    })
    await recomputePaymentRefundCompatibility(tx, attempt.paymentId)
  })
}

async function loadPaymentRefundServiceResult(
  attemptId: string,
  options: { finalizeLifecycle?: boolean } = {}
): Promise<PaymentRefundServiceResult> {
  const result = await db.$transaction(async (tx) => {
    const initial = await tx.paymentRefund.findUnique({ where: { id: attemptId } })
    if (!initial) throw new StripeRefundInvariantError("Reserved refund attempt not found")
    await lockPayment(tx, initial.paymentId)
    const attempt = await tx.paymentRefund.findUnique({ where: { id: initial.id } })
    if (!attempt) throw new StripeRefundInvariantError("Reserved refund attempt disappeared")
    const aggregate = await recomputePaymentRefundCompatibility(tx, attempt.paymentId)
    return { attempt, aggregate, paymentId: attempt.paymentId }
  })
  if (
    options.finalizeLifecycle !== false &&
    result.aggregate.paymentStatus === "REFUNDED"
  ) {
    await finalizeFullyRefundedMembershipLifecycleForPayment(result.paymentId)
  }
  return result
}

function providerRefundStatuses(result: ProviderRefundResult) {
  switch (result.status) {
    case "SUCCEEDED":
      return {
        refund: "SUCCEEDED" as const,
        operation: "SUCCEEDED" as const,
      }
    case "FAILED":
      return {
        refund: "FAILED" as const,
        operation: "TERMINAL_FAILED" as const,
      }
    case "CANCELED":
      return {
        refund: "CANCELED" as const,
        operation: "CANCELED" as const,
      }
    case "PROCESSING":
      return {
        refund: "PENDING" as const,
        operation: "IN_PROGRESS" as const,
      }
  }
}

export async function reconcileProviderNeutralRefundResult(
  attemptId: string,
  result: ProviderRefundResult,
  event?: {
    id: string
    createdAt: Date
  }
): Promise<PaymentRefundServiceResult> {
  const reconciled = await db.$transaction(async (tx) => {
    const seed = await tx.paymentRefund.findUnique({ where: { id: attemptId } })
    if (!seed) throw new StripeRefundInvariantError("Provider refund attempt not found")
    await lockPayment(tx, seed.paymentId)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE "refundId" = ${seed.id} FOR UPDATE`
    )
    const [attempt, payment, operation] = await Promise.all([
      tx.paymentRefund.findUnique({ where: { id: seed.id } }),
      tx.payment.findUnique({
        where: { id: seed.paymentId },
        include: {
          providerAccount: {
            select: { id: true, provider: true, externalMerchantAccountId: true },
          },
        },
      }),
      tx.paymentOperation.findFirst({
        where: { refundId: seed.id, type: "CREATE_REFUND" },
      }),
    ])
    if (!attempt || !payment?.providerAccount || !operation) {
      throw new StripeRefundInvariantError("Provider refund state is incomplete")
    }
    if (
      attempt.provider !== payment.providerAccount.provider ||
      attempt.providerAccountId !== payment.providerAccount.id
    ) {
      throw new StripeRefundInvariantError(
        "Provider refund attempt does not match its payment account"
      )
    }
    if (event) {
      if (attempt.lastProviderEventId === event.id) {
        const aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
        return { attempt, aggregate, paymentId: payment.id }
      }
      if (
        attempt.lastProviderEventCreatedAt &&
        event.createdAt < attempt.lastProviderEventCreatedAt
      ) {
        const aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
        return { attempt, aggregate, paymentId: payment.id }
      }
    }
    assertProviderRefundResultIdentity({
      result,
      provider: payment.providerAccount.provider,
      accountScopeId: payment.providerAccount.externalMerchantAccountId,
      providerPaymentId: requireNonEmpty(
        payment.providerTransactionId,
        "providerTransactionId"
      ),
      amountMinor: attempt.amountMinor,
      currency: attempt.currency,
    })
    if (
      attempt.providerRefundId &&
      attempt.providerRefundId !== result.providerRefundId
    ) {
      throw new StripeRefundInvariantError(
        "Provider refund attempt is already pinned to another refund"
      )
    }
    const statuses = providerRefundStatuses(result)
    const currentIsTerminal =
      attempt.status === "SUCCEEDED" ||
      attempt.status === "FAILED" ||
      attempt.status === "CANCELED"
    const nextIsTerminal =
      statuses.refund === "SUCCEEDED" ||
      statuses.refund === "FAILED" ||
      statuses.refund === "CANCELED"
    if (currentIsTerminal && attempt.status !== statuses.refund) {
      if (!nextIsTerminal) {
        const aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
        return { attempt, aggregate, paymentId: payment.id }
      }
      throw new StripeRefundInvariantError(
        "Provider refund event conflicts with an existing terminal result"
      )
    }
    const now = result.providerCreatedAt || new Date()
    const bookingFinalizationQueuedAt = new Date()
    const bookingFinalizationPending = Boolean(
      statuses.refund === "SUCCEEDED" &&
        attempt.source === PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION &&
        attempt.bookingId
    )
    const updatedAttempt = await tx.paymentRefund.update({
      where: { id: attempt.id },
      data: {
        providerRefundId: result.providerRefundId,
        status: statuses.refund,
        pendingReason:
          statuses.refund === "PENDING" ? "provider_processing" : null,
        failureReason:
          statuses.refund === "FAILED"
            ? result.failureMessage || result.failureCode || "provider_failed"
            : null,
        completedAt:
          statuses.refund === "SUCCEEDED" ||
          statuses.refund === "FAILED" ||
          statuses.refund === "CANCELED"
            ? now
            : null,
        lastProviderEventId: event?.id,
        lastProviderEventCreatedAt: event?.createdAt,
      },
    })
    await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        status: statuses.operation,
        providerResourceId: result.providerRefundId,
        completedAt:
          statuses.operation === "SUCCEEDED" ||
          statuses.operation === "TERMINAL_FAILED" ||
          statuses.operation === "CANCELED"
            ? now
            : null,
        nextRetryAt: bookingFinalizationPending
          ? bookingFinalizationQueuedAt
          : null,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastErrorCode: bookingFinalizationPending
          ? PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING
          : result.failureCode || null,
        lastErrorMessage: bookingFinalizationPending
          ? "The provider refund succeeded and its exact booking cancellation is queued for local finalization."
          : result.failureMessage || null,
        responseMetadata: {
          providerRefundId: result.providerRefundId,
          providerPaymentId: result.providerPaymentId,
          providerStatus: result.status,
          amountMinor: result.amountMinor,
          currency: result.currency,
          ...(bookingFinalizationPending
            ? {
                bookingCancellationFinalization: {
                  version: 1,
                  status: "PENDING",
                  queuedAt: bookingFinalizationQueuedAt.toISOString(),
                },
              }
            : {}),
        },
        attempts:
          operation.attemptCount > 0
            ? {
                update: {
                  where: {
                    operationId_attemptNumber: {
                      operationId: operation.id,
                      attemptNumber: operation.attemptCount,
                    },
                  },
                  data: {
                    status: statuses.operation,
                    providerResourceId: result.providerRefundId,
                    completedAt: now,
                    errorCode: result.failureCode || null,
                    errorMessage: result.failureMessage || null,
                  },
                },
              }
            : undefined,
      },
    })
    const aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
    return { attempt: updatedAttempt, aggregate, paymentId: payment.id }
  })
  if (reconciled.aggregate.paymentStatus === "REFUNDED") {
    await finalizeFullyRefundedMembershipLifecycleForPayment(reconciled.paymentId)
  }
  return reconciled
}

/**
 * Reconcile only refunds that Current reserved before contacting a provider.
 * The webhook has already been cryptographically verified (or independently
 * re-fetched by the adapter) and is scoped to the exact studio merchant
 * account. Unknown/external refunds deliberately remain in manual review.
 */
export async function reconcileProviderNeutralRefundEvent(input: {
  provider: PaymentProviderName
  providerAccountId: string
  providerRefundId: string
  eventId: string
  eventCreatedAt: Date
  normalizedStatus: string
  payload?: unknown
}) {
  const providerAccountId = requireNonEmpty(
    input.providerAccountId,
    "providerAccountId"
  )
  const providerRefundId = requireNonEmpty(
    input.providerRefundId,
    "providerRefundId"
  )
  const eventId = requireNonEmpty(input.eventId, "eventId")
  if (
    !(input.eventCreatedAt instanceof Date) ||
    !Number.isFinite(input.eventCreatedAt.getTime())
  ) {
    throw new Error("REFUND_WEBHOOK_EVENT_TIME_INVALID")
  }
  const references = extractProviderRefundExactReferences(input.payload)
  const referenceKeys = [
    ...references.idempotencyKeys,
    ...(input.provider === "ADYEN" ? references.providerReferences : []),
  ]
  const attempts = await db.paymentRefund.findMany({
    where: {
      providerAccountId,
      OR: [
        { providerRefundId },
        ...(references.attemptIds.length > 0
          ? [{ id: { in: [...references.attemptIds] } }]
          : []),
        ...(referenceKeys.length > 0
          ? [
              { providerIdempotencyKey: { in: referenceKeys } },
              {
                paymentOperations: {
                  some: {
                    type: "CREATE_REFUND" as const,
                    idempotencyKey: { in: referenceKeys },
                  },
                },
              },
            ]
          : []),
      ],
    },
    include: {
      payment: {
        include: {
          providerAccount: {
            select: {
              id: true,
              provider: true,
              externalMerchantAccountId: true,
            },
          },
        },
      },
      paymentOperations: {
        where: { type: "CREATE_REFUND" },
        select: { id: true, idempotencyKey: true },
      },
    },
    take: 4,
  })
  const match = matchProviderRefundWebhookAttempt(
    attempts.map((attempt) => ({
      refundAttemptId: attempt.id,
      provider: attempt.provider || input.provider,
      providerRefundId: attempt.providerRefundId,
      idempotencyKey: attempt.providerIdempotencyKey,
      operationIdempotencyKey:
        attempt.paymentOperations[0]?.idempotencyKey || null,
    })),
    { providerRefundId, references }
  )
  if (match.kind === "NO_MATCH") {
    throw new Error("REFUND_LEDGER_ENTRY_MISSING")
  }
  if (match.kind === "AMBIGUOUS") {
    throw new Error("REFUND_WEBHOOK_REFERENCE_AMBIGUOUS")
  }
  if (match.kind === "IDENTITY_CONFLICT") {
    throw new Error("REFUND_WEBHOOK_REFERENCE_CONFLICT")
  }
  const attempt = attempts.find(
    (candidate) => candidate.id === match.candidate.refundAttemptId
  )
  if (!attempt) throw new Error("REFUND_LEDGER_ENTRY_MISSING")
  const account = attempt.payment.providerAccount
  if (
    !account ||
    account.id !== providerAccountId ||
    account.provider !== input.provider ||
    attempt.provider !== input.provider ||
    attempt.providerAccountId !== providerAccountId
  ) {
    throw new Error("REFUND_ACCOUNT_SCOPE_MISMATCH")
  }
  const providerPaymentId = requireNonEmpty(
    attempt.payment.providerTransactionId,
    "providerTransactionId"
  )
  assertProviderRefundWebhookPayloadIdentity(input.payload, {
    providerPaymentId,
    amountMinor: attempt.amountMinor,
    currency: attempt.currency,
  })
  return reconcileProviderNeutralRefundResult(
    attempt.id,
    {
      provider: input.provider,
      accountScopeId: account.externalMerchantAccountId,
      providerRefundId,
      providerPaymentId,
      status: normalizeProviderRefundWebhookStatus(input.normalizedStatus),
      amountMinor: attempt.amountMinor,
      currency: attempt.currency,
      providerCreatedAt: input.eventCreatedAt,
      rawReference: { webhookEventId: eventId },
    },
    { id: eventId, createdAt: input.eventCreatedAt }
  )
}

async function markProviderNeutralRefundOutcomeUnknown(input: {
  attemptId: string
  operationId: string
}) {
  await db.$transaction(async (tx) => {
    const seed = await tx.paymentRefund.findUnique({
      where: { id: input.attemptId },
      select: { paymentId: true },
    })
    if (!seed) return

    // Keep the same lock order as result reconciliation. A timeout and a
    // webhook/API result can otherwise both read IN_PROGRESS and the timeout
    // can overwrite the provider's newer durable truth after it commits.
    await lockPayment(tx, seed.paymentId)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentRefund" WHERE id = ${input.attemptId} FOR UPDATE`
    )

    const [attempt, operation] = await Promise.all([
      tx.paymentRefund.findUnique({ where: { id: input.attemptId } }),
      tx.paymentOperation.findUnique({ where: { id: input.operationId } }),
    ])
    if (
      !attempt ||
      !operation ||
      attempt.paymentId !== seed.paymentId ||
      operation.type !== "CREATE_REFUND" ||
      operation.refundId !== attempt.id
    ) {
      return
    }

    // Only the exact pre-result state can become ambiguous. Any provider ID,
    // pending/terminal refund result, or non-IN_PROGRESS operation is evidence
    // that another path already recorded a more authoritative outcome.
    if (
      operation.status !== "IN_PROGRESS" ||
      attempt.status !== "REQUESTING" ||
      attempt.providerRefundId
    ) {
      return
    }

    await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        status: "OUTCOME_UNKNOWN",
        leaseOwner: null,
        leaseExpiresAt: null,
        lastErrorCode: "PROVIDER_REFUND_OUTCOME_UNKNOWN",
        lastErrorMessage:
          "The provider refund result is ambiguous and requires reconciliation.",
        attempts:
          operation.attemptCount > 0
            ? {
                update: {
                  where: {
                    operationId_attemptNumber: {
                      operationId: operation.id,
                      attemptNumber: operation.attemptCount,
                    },
                  },
                  data: {
                    status: "OUTCOME_UNKNOWN",
                    completedAt: new Date(),
                    errorCode: "PROVIDER_REFUND_OUTCOME_UNKNOWN",
                    errorMessage:
                      "The provider refund result is ambiguous and requires reconciliation.",
                  },
                },
              }
            : undefined,
      },
    })
    await tx.paymentRefund.update({
      where: { id: attempt.id },
      data: {
        status: "REQUESTING",
        pendingReason: "provider_outcome_unknown",
        failureReason: null,
      },
    })
  })
}

async function recordProviderNeutralRefundPreWriteFailure(input: {
  attemptId: string
  operationId: string
  error: unknown
}) {
  const errorMessage =
    input.error instanceof Error
      ? input.error.message.slice(0, 500)
      : "The provider account is unavailable before the refund request"

  await db.$transaction(async (tx) => {
    const seed = await tx.paymentRefund.findUnique({
      where: { id: input.attemptId },
      select: { paymentId: true },
    })
    if (!seed) return

    // This is the same lock order used by result reconciliation. Although no
    // provider write was attempted on this path, an administrative transition
    // or recovery worker may still be examining the same pinned operation.
    await lockPayment(tx, seed.paymentId)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentRefund" WHERE id = ${input.attemptId} FOR UPDATE`
    )

    const [attempt, operation] = await Promise.all([
      tx.paymentRefund.findUnique({ where: { id: input.attemptId } }),
      tx.paymentOperation.findUnique({ where: { id: input.operationId } }),
    ])
    if (
      !attempt ||
      !operation ||
      attempt.paymentId !== seed.paymentId ||
      operation.type !== "CREATE_REFUND" ||
      operation.refundId !== attempt.id
    ) {
      return
    }
    if (
      operation.status !== "IN_PROGRESS" ||
      attempt.status !== "REQUESTING" ||
      attempt.providerRefundId
    ) {
      return
    }

    const completedAt = new Date()
    await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        status: "TERMINAL_FAILED",
        completedAt,
        nextRetryAt: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastErrorCode: "PROVIDER_UNAVAILABLE_BEFORE_WRITE",
        lastErrorMessage: errorMessage,
        attempts:
          operation.attemptCount > 0
            ? {
                update: {
                  where: {
                    operationId_attemptNumber: {
                      operationId: operation.id,
                      attemptNumber: operation.attemptCount,
                    },
                  },
                  data: {
                    status: "TERMINAL_FAILED",
                    completedAt,
                    errorCode: "PROVIDER_UNAVAILABLE_BEFORE_WRITE",
                    errorMessage,
                  },
                },
              }
            : undefined,
      },
    })
    await tx.paymentRefund.update({
      where: { id: attempt.id },
      data: {
        status: "FAILED",
        pendingReason: null,
        failureReason: errorMessage,
        completedAt,
      },
    })
    await recomputePaymentRefundCompatibility(tx, attempt.paymentId)
  })
}

async function executeProviderNeutralRefund(
  reservation: {
    attempt: PaymentRefund
    payment: Payment
    aggregate: PaymentRefundAggregate
  }
): Promise<PaymentRefundServiceResult> {
  if (!reservation.attempt.providerAccountId || !reservation.attempt.provider) {
    throw new StripeRefundInvariantError("Provider refund account is missing")
  }
  const operation = await db.paymentOperation.findFirst({
    where: { refundId: reservation.attempt.id, type: "CREATE_REFUND" },
  })
  if (!operation) {
    throw new StripeRefundInvariantError("Provider refund operation is missing")
  }
  if (operation.status === "OUTCOME_UNKNOWN") {
    throw new PaymentRefundRequestError(
      "AMBIGUOUS_RESULT",
      reservation.attempt.id,
      "Provider refund result is uncertain and requires reconciliation"
    )
  }
  if (reservation.attempt.providerRefundId) {
    return {
      attempt: reservation.attempt,
      aggregate: reservation.aggregate,
      paymentId: reservation.payment.id,
    }
  }
  const {
    getPaymentProviderExecutionResolver,
  } = await import("./payments/provider-platform-runtime")
  const { claimProviderPaymentOperation } = await import(
    "./payments/payment-operation-service"
  )
  const claimed = await claimProviderPaymentOperation({
    operationId: operation.id,
    workerId: `provider-refund:${reservation.attempt.id}`,
  })
  if (!claimed) {
    throw new PaymentRefundRequestError(
      "AMBIGUOUS_RESULT",
      reservation.attempt.id,
      "Provider refund operation is already in progress or requires reconciliation"
    )
  }
  const isFullRefund =
    reservation.attempt.amountMinor ===
    (reservation.payment.amountMinor ?? reservation.payment.amount)
  const resolver = getPaymentProviderExecutionResolver()
  let execution: Awaited<ReturnType<typeof resolver.resolve>>
  try {
    execution = await resolver.resolve({
      providerAccountId: reservation.attempt.providerAccountId,
      credentialVersionId: operation.credentialVersionId,
      expectedStudioId: reservation.payment.studioId,
      locationId: reservation.payment.locationId,
      purpose: "REFUND",
      requiredCapability: isFullRefund ? "FULL_REFUNDS" : "PARTIAL_REFUNDS",
    })
    if (!execution.adapter.createRefund) {
      throw new StripeRefundInvariantError("Provider refunds are unavailable")
    }
  } catch (error) {
    await recordProviderNeutralRefundPreWriteFailure({
      attemptId: reservation.attempt.id,
      operationId: operation.id,
      error,
    })
    return loadPaymentRefundServiceResult(reservation.attempt.id, {
      finalizeLifecycle: false,
    })
  }
  try {
    const result = await execution.adapter.createRefund(execution.context, {
      localPaymentId: reservation.payment.id,
      providerPaymentId: requireNonEmpty(
        reservation.payment.providerTransactionId,
        "providerTransactionId"
      ),
      amountMinor: reservation.attempt.amountMinor,
      currency: reservation.attempt.currency,
      idempotencyKey:
        reservation.attempt.providerIdempotencyKey ||
        requireNonEmpty(operation.idempotencyKey, "providerIdempotencyKey"),
      reason: reservation.attempt.reason,
      metadata: {
        paymentId: reservation.payment.id,
        refundAttemptId: reservation.attempt.id,
        refundIdempotencyKey:
          reservation.attempt.providerIdempotencyKey ||
          requireNonEmpty(operation.idempotencyKey, "providerIdempotencyKey"),
        operationKey: reservation.attempt.operationKey,
        studioId: reservation.payment.studioId,
      },
    })
    return await reconcileProviderNeutralRefundResult(
      reservation.attempt.id,
      {
        ...result,
        rawReference: {
          ...(result.rawReference || {}),
          refundAttemptId: reservation.attempt.id,
          refundIdempotencyKey:
            reservation.attempt.providerIdempotencyKey ||
            requireNonEmpty(operation.idempotencyKey, "providerIdempotencyKey"),
        },
      }
    )
  } catch (error) {
    const [committed, committedOperation] = await Promise.all([
      loadPaymentRefundServiceResult(reservation.attempt.id, {
        finalizeLifecycle: false,
      }).catch(() => null),
      db.paymentOperation.findUnique({
        where: { id: operation.id },
        select: { status: true },
      }).catch(() => null),
    ])
    if (
      committed?.attempt.status === "SUCCEEDED" &&
      committed.attempt.providerRefundId &&
      committedOperation?.status === "SUCCEEDED"
    ) {
      return committed
    }
    if (isDefinitiveProviderRefundFailure(error)) {
      await recordProviderNeutralRefundPreWriteFailure({
        attemptId: reservation.attempt.id,
        operationId: operation.id,
        error,
      })
      throw new PaymentRefundRequestError(
        "DEFINITIVE_FAILURE",
        reservation.attempt.id,
        error.message,
        { cause: error }
      )
    }
    await markProviderNeutralRefundOutcomeUnknown({
      attemptId: reservation.attempt.id,
      operationId: operation.id,
    })
    throw new PaymentRefundRequestError(
      "AMBIGUOUS_RESULT",
      reservation.attempt.id,
      error instanceof Error
        ? `Provider refund result is uncertain and requires reconciliation: ${error.message}`
        : "Provider refund result is uncertain and requires reconciliation"
    )
  }
}

export async function executeReservedPaymentRefund(
  attemptId: string
): Promise<PaymentRefundServiceResult> {
  const normalizedAttemptId = requireNonEmpty(attemptId, "attemptId")
  const current = await loadPaymentRefundServiceResult(normalizedAttemptId)
  const payment = await db.payment.findUnique({ where: { id: current.paymentId } })
  if (!payment) throw new StripeRefundInvariantError("Reserved refund payment disappeared")
  const reservation = { attempt: current.attempt, payment, aggregate: current.aggregate }

  if (reservation.attempt.status === "SUCCEEDED") {
    return { attempt: reservation.attempt, aggregate: reservation.aggregate, paymentId: reservation.payment.id }
  }
  if (reservation.attempt.status === "FAILED" || reservation.attempt.status === "CANCELED") {
    throw new StripeRefundInvariantError(
      "A terminal failed/canceled attempt cannot be executed; reserve a new attempt"
    )
  }

  if (reservation.attempt.provider && reservation.attempt.providerAccountId) {
    return executeProviderNeutralRefund(reservation)
  }

  const runtime = getStripeRuntime(
    reservation.attempt.stripeProcessor,
    reservation.attempt.stripeAccountScopeId
  )
  let refund: Stripe.Refund
  const isRetrievingExistingRefund = Boolean(reservation.attempt.stripeRefundId)
  let requestPhase: "RETRIEVE" | "DISCOVERY" | "PREFLIGHT" | "CREATE" =
    isRetrievingExistingRefund ? "RETRIEVE" : "DISCOVERY"
  try {
    if (isRetrievingExistingRefund && reservation.attempt.stripeRefundId) {
      refund = await retrieveStripeRefundForRuntime(
        runtime,
        reservation.attempt.stripeRefundId
      )
    } else {
      // Stripe only retains idempotency keys for a bounded period. Always look
      // for the provider object first so a crash-after-create retry cannot issue
      // a second refund after the original key has aged out.
      const paymentIntentId = requireNonEmpty(
        reservation.payment.stripePaymentIntentId,
        "stripePaymentIntentId"
      )
      const discoveredRefund = await findStripeRefundForReservedAttempt({
        runtime,
        paymentIntentId,
        attempt: reservation.attempt,
      })
      if (discoveredRefund) {
        refund = discoveredRefund
      } else {
        // Validate the provider object under the immutable account scope before
        // issuing the irreversible refund request. Local legacy fields are not
        // sufficient evidence of provider currency, amount, or charge ownership.
        requestPhase = "PREFLIGHT"
        await preflightStripePaymentIntentForRefund(runtime, reservation.payment)

        // Close the common webhook/API race after provider discovery. If the
        // attempt was pinned while these reads were in flight, recurse into its
        // now-provider-backed state instead of creating another object.
        const observed = await loadPaymentRefundServiceResult(reservation.attempt.id)
        if (
          observed.attempt.status !== reservation.attempt.status ||
          observed.attempt.stripeRefundId !== reservation.attempt.stripeRefundId
        ) {
          return executeReservedPaymentRefund(reservation.attempt.id)
        }

        requestPhase = "CREATE"
        refund = await createStripeRefundForRuntime({
          runtime,
          paymentIntentId,
          amountMinor: reservation.attempt.amountMinor,
          stripeIdempotencyKey: reservation.attempt.stripeIdempotencyKey,
          metadata: {
            [PAYMENT_REFUND_METADATA_ATTEMPT_ID]: reservation.attempt.id,
            [PAYMENT_REFUND_METADATA_PAYMENT_ID]: reservation.payment.id,
            [PAYMENT_REFUND_METADATA_OPERATION_KEY]: reservation.attempt.operationKey,
            [PAYMENT_REFUND_METADATA_SOURCE]: reservation.attempt.source,
            ...(reservation.attempt.bookingId
              ? { [PAYMENT_REFUND_METADATA_BOOKING_ID]: reservation.attempt.bookingId }
              : {}),
          },
        })
      }
    }
  } catch (error) {
    // A failed lookup cannot prove that an already-created refund ceased to
    // exist, even if Stripe returned a 4xx. Keep its amount reserved.
    const definitive =
      requestPhase === "CREATE" && isDefinitiveStripeRefundRequestFailure(error)
    await recordStripeRefundRequestError(reservation.attempt, error, definitive)
    const observed = await loadPaymentRefundServiceResult(reservation.attempt.id)
    if (
      observed.attempt.status !== reservation.attempt.status &&
      (observed.attempt.status === "SUCCEEDED" ||
        observed.attempt.status === "PENDING" ||
        observed.attempt.status === "REQUIRES_ACTION")
    ) {
      // A webhook can reconcile the object before a timed-out API request
      // returns. Prefer that provider-backed state over reporting ambiguity.
      return observed
    }
    throw new PaymentRefundRequestError(
      definitive ? "DEFINITIVE_FAILURE" : "AMBIGUOUS_RESULT",
      reservation.attempt.id,
      definitive
        ? "Stripe rejected the refund request"
        : "Stripe refund result is uncertain; retry the same operation to reconcile it",
      { cause: error }
    )
  }

  return reconcileExactPaymentRefundAttempt({
    attemptId: reservation.attempt.id,
    refund,
    processor: runtime.processor,
    accountScopeId: requireNonEmpty(runtime.accountScopeId, "Stripe account scope"),
  })
}

export async function requestPaymentRefund(
  input: PaymentRefundRequestInput
): Promise<PaymentRefundServiceResult> {
  const normalized = normalizePaymentRefundRequestInput(input)
  const reservation = await db.$transaction((tx) =>
    reservePaymentRefundAttemptCore(tx, normalized)
  )
  return executeReservedPaymentRefund(reservation.attempt.id)
}

async function findStrictlyScopedPayment(input: {
  processor: StripeProcessor
  accountScopeId: string
  paymentIntentId?: string | null
  chargeId?: string | null
  paymentIdHint?: string | null
}) {
  if (!input.paymentIntentId && !input.chargeId) return null
  const candidates = await db.payment.findMany({
    where: {
      stripeProcessor: input.processor,
      // This lookup is used only by the historical Stripe webhook/refund
      // reconciler. Provider-neutral Stripe rows retain compatibility IDs but
      // must be handled by their pinned ProviderAccount and credential.
      provider: null,
      providerAccountId: null,
      providerTransactionId: null,
      providerSessionId: null,
      OR: [
        ...(input.paymentIdHint ? [{ id: input.paymentIdHint }] : []),
        ...(input.paymentIntentId
          ? [{ stripePaymentIntentId: input.paymentIntentId }]
          : []),
        ...(input.chargeId ? [{ stripeChargeId: input.chargeId }] : []),
      ],
    },
  })
  const scoped = candidates.filter((payment) => {
    if (payment.stripeConnectedAccountId !== input.accountScopeId) return false
    return Boolean(
      (input.paymentIntentId &&
        payment.stripePaymentIntentId === input.paymentIntentId) ||
        (input.chargeId && payment.stripeChargeId === input.chargeId)
    )
  })
  const distinct = new Map(scoped.map((payment) => [payment.id, payment]))
  if (distinct.size > 1) {
    throw new StripeRefundInvariantError(
      "Stripe refund identifiers resolve to conflicting application payments"
    )
  }
  const payment = [...distinct.values()][0] || null
  if (!payment) return null
  if (input.paymentIdHint && payment.id !== input.paymentIdHint) {
    throw new StripeRefundInvariantError(
      "Stripe refund metadata payment does not match its provider identifiers"
    )
  }

  if (
    input.paymentIntentId &&
    payment.stripePaymentIntentId &&
    payment.stripePaymentIntentId !== input.paymentIntentId
  ) {
    throw new StripeRefundInvariantError("Refund PaymentIntent does not match payment metadata")
  }
  if (input.chargeId && payment.stripeChargeId && payment.stripeChargeId !== input.chargeId) {
    throw new StripeRefundInvariantError("Refund charge does not match payment metadata")
  }
  return payment
}

async function createOrFindExternalRefundAttempt(input: {
  payment: Payment
  refund: Stripe.Refund
  processor: StripeProcessor
  accountScopeId: string
  eventType: string
}) {
  const snapshot = snapshotStripeRefundLifecycle(input.refund)
  return db.$transaction(async (tx) => {
    await lockPayment(tx, input.payment.id)
    const payment = await tx.payment.findUnique({ where: { id: input.payment.id } })
    if (!payment) throw new StripeRefundInvariantError("External refund payment disappeared")
    const scope = requirePinnedPaymentRefundScope(payment)
    if (
      scope.processor !== input.processor ||
      scope.accountScopeId !== input.accountScopeId
    ) {
      throw new StripeRefundInvariantError("External refund scope does not match payment")
    }
    if (requirePaymentCurrency(payment.currency) !== snapshot.currency) {
      throw new StripeRefundInvariantError("External refund currency does not match payment")
    }

    const existing = await tx.paymentRefund.findFirst({
      where: {
        stripeProcessor: input.processor,
        stripeAccountScopeId: input.accountScopeId,
        stripeRefundId: snapshot.stripeRefundId,
      },
    })
    if (existing) return existing

    let refunds = await tx.paymentRefund.findMany({ where: { paymentId: payment.id } })
    if (input.eventType !== "charge.refunded") {
      refunds = await ensureLegacyRefundBaseline(tx, payment, refunds)
    }
    // A complete charge listing can replace a conservative legacy baseline,
    // but do not erase that evidence until the listing total is validated.
    const aggregate = deriveRefundAggregateForPayment(payment, refunds, {
      excludeLegacyBaseline: input.eventType === "charge.refunded",
    })
    if (
      snapshot.status === "SUCCEEDED" ||
      snapshot.status === "PENDING" ||
      snapshot.status === "REQUIRES_ACTION"
    ) {
      assertPaymentRefundCapacity(aggregate, snapshot.amountMinor)
    }

    return tx.paymentRefund.create({
      data: {
        paymentId: payment.id,
        studioId: payment.studioId,
        bookingId: null,
        operationKey: `stripe-external:${snapshot.stripeRefundId}`,
        attemptNumber: 1,
        stripeIdempotencyKey: `stripe-existing:${input.processor}:${input.accountScopeId}:${snapshot.stripeRefundId}`,
        stripeRefundId: snapshot.stripeRefundId,
        stripeProcessor: input.processor,
        stripeAccountScopeId: input.accountScopeId,
        amountMinor: snapshot.amountMinor,
        currency: snapshot.currency,
        source: PAYMENT_REFUND_SOURCE_STRIPE_EXTERNAL,
        reason: `Discovered from ${input.eventType}`,
        status: "REQUESTING",
      },
    })
  })
}

export async function reconcileStripeRefundEvent(input: {
  refund: Stripe.Refund
  eventId: string
  eventCreated: number
  eventType: "refund.created" | "refund.updated" | "refund.failed" | "charge.refunded"
  processor: StripeProcessor
  accountScopeId: string
  runtime?: StripeRuntime
  deferPaymentCompatibility?: boolean
}): Promise<StripeRefundWebhookResult> {
  const accountScopeId = requireNonEmpty(input.accountScopeId, "Stripe webhook account scope")
  const refundId = requireNonEmpty(input.refund.id, "Stripe refund id")
  let attempt = await db.paymentRefund.findFirst({
    where: {
      stripeProcessor: input.processor,
      stripeAccountScopeId: accountScopeId,
      stripeRefundId: refundId,
    },
  })

  const metadata = input.refund.metadata || {}
  const metadataAttemptId = normalizeOptionalText(metadata[PAYMENT_REFUND_METADATA_ATTEMPT_ID])
  if (attempt?.provider || attempt?.providerAccountId) {
    return {
      ignored: true,
      reason:
        "Provider-neutral Stripe refunds are reconciled by the pinned provider webhook",
    }
  }
  if (attempt && metadataAttemptId && attempt.id !== metadataAttemptId) {
    throw new StripeRefundInvariantError(
      "Stripe refund metadata points to a different scoped refund attempt"
    )
  }
  if (!attempt && metadataAttemptId) {
    attempt = await db.paymentRefund.findUnique({ where: { id: metadataAttemptId } })
    if (!attempt) {
      // The local REQUESTING row is committed before Stripe is called. A miss is
      // therefore either a short replication race or corrupt metadata; a 500
      // lets Stripe retry instead of inventing a second external operation.
      throw new StripeRefundInvariantError(
        "Stripe refund references a local attempt that is not available"
      )
    }
    if (attempt.provider || attempt.providerAccountId) {
      return {
        ignored: true,
        reason:
          "Provider-neutral Stripe refunds are reconciled by the pinned provider webhook",
      }
    }
    if (
      attempt.stripeProcessor !== input.processor ||
      attempt.stripeAccountScopeId !== accountScopeId ||
      (metadata[PAYMENT_REFUND_METADATA_PAYMENT_ID] &&
        metadata[PAYMENT_REFUND_METADATA_PAYMENT_ID] !== attempt.paymentId) ||
      (metadata[PAYMENT_REFUND_METADATA_OPERATION_KEY] &&
        metadata[PAYMENT_REFUND_METADATA_OPERATION_KEY] !== attempt.operationKey) ||
      (metadata[PAYMENT_REFUND_METADATA_SOURCE] &&
        metadata[PAYMENT_REFUND_METADATA_SOURCE] !== attempt.source) ||
      (metadata[PAYMENT_REFUND_METADATA_BOOKING_ID] &&
        metadata[PAYMENT_REFUND_METADATA_BOOKING_ID] !== attempt.bookingId)
    ) {
      throw new StripeRefundInvariantError("Stripe refund metadata does not match its local attempt")
    }
  }
  if (attempt && metadataAttemptId) {
    assertDiscoveredStripeRefundMetadataMatchesAttempt(input.refund, attempt)
  }

  if (
    attempt &&
    ((metadata[PAYMENT_REFUND_METADATA_PAYMENT_ID] &&
      metadata[PAYMENT_REFUND_METADATA_PAYMENT_ID] !== attempt.paymentId) ||
      (metadata[PAYMENT_REFUND_METADATA_OPERATION_KEY] &&
        metadata[PAYMENT_REFUND_METADATA_OPERATION_KEY] !== attempt.operationKey) ||
      (metadata[PAYMENT_REFUND_METADATA_SOURCE] &&
        metadata[PAYMENT_REFUND_METADATA_SOURCE] !== attempt.source) ||
      (metadata[PAYMENT_REFUND_METADATA_BOOKING_ID] &&
        metadata[PAYMENT_REFUND_METADATA_BOOKING_ID] !== attempt.bookingId))
  ) {
    throw new StripeRefundInvariantError("Stripe refund metadata conflicts with its scoped row")
  }

  if (!attempt) {
    const refundChargeId = stripeObjectId(input.refund.charge)
    if (input.runtime && refundChargeId) {
      if (
        input.runtime.processor !== input.processor ||
        input.runtime.accountScopeId !== accountScopeId
      ) {
        throw new StripeRefundInvariantError("Refund webhook runtime scope is inconsistent")
      }
      const charge = await input.runtime.stripe.charges.retrieve(
        refundChargeId,
        getStripeRequestOptions(input.runtime)
      )
      await reconcileStripeChargeRefunded({
        charge,
        eventId: input.eventId,
        eventCreated: input.eventCreated,
        processor: input.processor,
        accountScopeId,
        runtime: input.runtime,
      })
      attempt = await db.paymentRefund.findFirst({
        where: {
          stripeProcessor: input.processor,
          stripeAccountScopeId: accountScopeId,
          stripeRefundId: refundId,
        },
      })
      if (!attempt) {
        throw new StripeRefundInvariantError(
          "Authoritative Stripe charge reconciliation did not produce the refund row"
        )
      }
    }
  }

  if (!attempt) {
    const payment = await findStrictlyScopedPayment({
      processor: input.processor,
      accountScopeId,
      paymentIntentId: stripeObjectId(input.refund.payment_intent),
      chargeId: stripeObjectId(input.refund.charge),
      paymentIdHint: normalizeOptionalText(metadata[PAYMENT_REFUND_METADATA_PAYMENT_ID]),
    })
    if (!payment) {
      return {
        ignored: true,
        reason: "No strictly scoped application payment matched the Stripe refund",
      }
    }
    attempt = await createOrFindExternalRefundAttempt({
      payment,
      refund: input.refund,
      processor: input.processor,
      accountScopeId,
      eventType: input.eventType,
    })
  }

  const result = await reconcileExactPaymentRefundAttempt({
    attemptId: attempt.id,
    refund: input.refund,
    processor: input.processor,
    accountScopeId,
    eventId: requireNonEmpty(input.eventId, "Stripe event id"),
    eventCreatedAt: new Date(input.eventCreated * 1_000),
    eventType: input.eventType,
    deferPaymentCompatibility: input.deferPaymentCompatibility,
  })
  return { ignored: false, ...result }
}

export async function reconcileStripeChargeRefunded(input: {
  charge: Stripe.Charge
  eventId: string
  eventCreated: number
  processor: StripeProcessor
  accountScopeId: string
  runtime: StripeRuntime
}) {
  const accountScopeId = requireNonEmpty(input.accountScopeId, "Stripe webhook account scope")
  if (
    input.runtime.processor !== input.processor ||
    input.runtime.accountScopeId !== accountScopeId
  ) {
    throw new StripeRefundInvariantError("Charge refund runtime scope is inconsistent")
  }

  const chargeId = requireNonEmpty(input.charge.id, "Stripe charge id")
  const charge = await input.runtime.stripe.charges.retrieve(
    chargeId,
    getStripeRequestOptions(input.runtime)
  )
  if (charge.id !== chargeId) {
    throw new StripeRefundInvariantError("Retrieved Stripe charge identity changed")
  }

  const paymentIntentId = stripeObjectId(charge.payment_intent)
  const payment = await findStrictlyScopedPayment({
    processor: input.processor,
    accountScopeId,
    paymentIntentId,
    chargeId: charge.id,
  })
  if (!payment) {
    return { ignored: true as const, reason: "No scoped payment matched the refunded charge" }
  }
  if (requirePaymentCurrency(payment.currency) !== requirePaymentCurrency(charge.currency)) {
    throw new StripeRefundInvariantError("Refunded charge currency does not match payment")
  }
  if (
    requirePaymentAmountMinor(payment.amount) !==
    requirePaymentAmountMinor(charge.amount)
  ) {
    throw new StripeRefundInvariantError("Refunded charge amount does not match payment")
  }

  const refunds: Stripe.Refund[] = []
  let startingAfter: string | undefined
  for (;;) {
    const page = await input.runtime.stripe.refunds.list(
      {
        charge: charge.id,
        limit: 100,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      },
      getStripeRequestOptions(input.runtime)
    )
    refunds.push(...page.data)
    if (!page.has_more) break
    const lastRefundId = page.data.at(-1)?.id
    if (!lastRefundId || refunds.length >= 10_000) {
      throw new StripeRefundInvariantError(
        "Stripe refund listing could not be paginated safely"
      )
    }
    startingAfter = lastRefundId
  }
  for (const refund of refunds) {
    await reconcileStripeRefundEvent({
      refund,
      eventId: input.eventId,
      eventCreated: input.eventCreated,
      eventType: "charge.refunded",
      processor: input.processor,
      accountScopeId,
      deferPaymentCompatibility: true,
    })
  }

  const aggregate = await db.$transaction(async (tx) => {
    await lockPayment(tx, payment.id)
    const currentPayment = await tx.payment.findUnique({ where: { id: payment.id } })
    if (!currentPayment) {
      throw new StripeRefundInvariantError(
        "Payment disappeared during authoritative refund reconciliation"
      )
    }
    const refundRows = await tx.paymentRefund.findMany({
      where: { paymentId: payment.id },
    })
    const authoritativeAggregate = deriveRefundAggregateForPayment(
      currentPayment,
      refundRows,
      { excludeLegacyBaseline: true }
    )
    if (authoritativeAggregate.overCommittedAmountMinor > 0) {
      throw new StripeRefundInvariantError(
        "Authoritative Stripe refund rows exceed the payment amount"
      )
    }
    const listedRefundIds = new Set(refunds.map((refund) => refund.id))
    const ledgerRefundIds = new Set(
      refundRows
        .filter(
          (refund) =>
            refund.source !== PAYMENT_REFUND_SOURCE_LEGACY_BASELINE &&
            Boolean(refund.stripeRefundId)
        )
        .map((refund) => refund.stripeRefundId as string)
    )
    if (
      listedRefundIds.size !== ledgerRefundIds.size ||
      [...listedRefundIds].some((refundId) => !ledgerRefundIds.has(refundId)) ||
      [...ledgerRefundIds].some((refundId) => !listedRefundIds.has(refundId))
    ) {
      throw new StripeRefundInvariantError(
        "Refund ledger identities do not match the complete Stripe charge listing"
      )
    }
    if (authoritativeAggregate.succeededAmountMinor !== charge.amount_refunded) {
      throw new StripeRefundInvariantError(
        `Refund ledger/Stripe charge mismatch (${authoritativeAggregate.succeededAmountMinor} != ${charge.amount_refunded})`
      )
    }

    // Only now has the complete Stripe listing been proven to match the charge.
    // Replace the conservative compatibility baseline and Payment fields in the
    // same transaction so a failed validation cannot erase legacy evidence.
    await tx.paymentRefund.deleteMany({
      where: {
        paymentId: payment.id,
        source: PAYMENT_REFUND_SOURCE_LEGACY_BASELINE,
      },
    })
    return recomputePaymentRefundCompatibility(tx, payment.id)
  })
  if (aggregate.paymentStatus === "REFUNDED") {
    await finalizeFullyRefundedMembershipLifecycleForPayment(payment.id)
  }

  return {
    ignored: false as const,
    paymentId: payment.id,
    aggregate,
    fullyRefunded: aggregate.succeededAmountMinor >= requirePaymentAmountMinor(payment.amount),
  }
}
