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
import {
  assertPaymentOperationReplayMatches,
  buildPaymentOperationKey,
  createPaymentOperationReservation,
} from "./payments/operations"
import { createRyftClient, type RyftClient } from "./ryft/client"
import type { RyftPaymentTransaction } from "./ryft/types"
import {
  assertRyftRefundPaymentSession,
  isDefinitiveRyftRefundFailure,
  selectRyftRefundReconciliationCandidate,
  snapshotRyftRefundTransaction,
  type RyftRefundSnapshot,
} from "./ryft-refunds"

export const PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION = "BOOKING_CANCELLATION" as const
export const PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK =
  "BOOKING_CONFIRMATION_ROLLBACK" as const
export const PAYMENT_REFUND_SOURCE_STRIPE_EXTERNAL = "STRIPE_EXTERNAL" as const
export const PAYMENT_REFUND_SOURCE_RYFT_EXTERNAL = "RYFT_EXTERNAL" as const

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
  | "provider"
  | "providerAccountScopeId"
  | "providerPaymentSessionId"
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
    normalized.source === PAYMENT_REFUND_SOURCE_STRIPE_EXTERNAL ||
    normalized.source === PAYMENT_REFUND_SOURCE_RYFT_EXTERNAL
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
  | "provider"
  | "providerAccountScopeId"
  | "providerPaymentSessionId"
>

type RefundLedgerScopeRow = Pick<
  PaymentRefund,
  | "paymentId"
  | "studioId"
  | "currency"
  | "stripeProcessor"
  | "stripeAccountScopeId"
  | "provider"
  | "providerAccountScopeId"
>

type PinnedProviderRefundScope =
  | { provider: "STRIPE"; accountScopeId: string; stripeProcessor: StripeProcessor }
  | { provider: "RYFT"; accountScopeId: string; stripeProcessor: "PRIMARY" }

function requirePinnedProviderRefundScope(
  payment: Pick<
    Payment,
    | "provider"
    | "providerAccountScopeId"
    | "stripeProcessor"
    | "stripeConnectedAccountId"
  >
): PinnedProviderRefundScope {
  if (payment.provider === "RYFT") {
    const accountScopeId = requireNonEmpty(
      payment.providerAccountScopeId,
      "Ryft payment account scope"
    )
    return { provider: "RYFT", accountScopeId, stripeProcessor: "PRIMARY" }
  }
  const legacy = requirePinnedPaymentRefundScope(payment)
  return {
    provider: "STRIPE",
    accountScopeId: legacy.accountScopeId,
    stripeProcessor: legacy.processor,
  }
}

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
  const scope = requirePinnedProviderRefundScope(payment)
  const currency = requirePaymentCurrency(payment.currency)
  for (const refund of refunds) {
    const providerScopeMatches =
      scope.provider === "RYFT"
        ? refund.provider === "RYFT" &&
          refund.providerAccountScopeId === scope.accountScopeId
        : refund.provider === "STRIPE" &&
          refund.stripeProcessor === scope.stripeProcessor &&
          refund.stripeAccountScopeId === scope.accountScopeId
    if (
      refund.paymentId !== payment.id ||
      refund.studioId !== payment.studioId ||
      refund.currency !== currency ||
      !providerScopeMatches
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

async function ensureLegacyRefundBaseline(
  tx: Prisma.TransactionClient,
  payment: PaymentWithRefundFields,
  refunds: PaymentRefund[]
) {
  if (payment.provider !== "STRIPE") return refunds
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
      provider: "STRIPE",
      providerAccountScopeId: scope.accountScopeId,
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
  assertRefundLedgerRowsMatchPayment(payment, refunds)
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
  const payment = await tx.payment.findUnique({ where: { id: paymentId } })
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
    .filter((refund) => refund.providerRefundId || refund.stripeRefundId)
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
  await tx.payment.update({
    where: { id: payment.id },
    data: {
      status: nextStatus,
      refundedAmount:
        aggregate.succeededAmountMinor > 0
          ? toMajorCurrencyAmount(aggregate.succeededAmountMinor, payment.currency)
          : null,
      refundedAt: latestCompletedAt,
      ...(payment.provider === "STRIPE"
        ? { stripeRefundId: latestSucceeded?.stripeRefundId || payment.stripeRefundId }
        : {}),
    },
  })

  return aggregate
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

async function reservePaymentRefundAttemptCore(
  tx: Prisma.TransactionClient,
  input: NormalizedPaymentRefundRequestInput
) {
    await lockPayment(tx, input.paymentId)
    const payment = await tx.payment.findUnique({ where: { id: input.paymentId } })
    if (!payment) throw new StripeRefundInvariantError("Payment not found")

    const paymentAmountMinor = requirePaymentAmountMinor(payment.amount)
    const currency = requirePaymentCurrency(payment.currency)
    const scope = requirePinnedProviderRefundScope(payment)
    if (scope.provider === "STRIPE" && !payment.stripePaymentIntentId) {
      throw new StripeRefundInvariantError("Payment does not have a Stripe PaymentIntent")
    }
    if (scope.provider === "RYFT" && !payment.providerPaymentSessionId) {
      throw new StripeRefundInvariantError("Payment does not have a Ryft Payment Session")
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

    if (input.source === PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION) {
      const priorBookingCancellation = refunds.find(
        (refund) =>
          refund.source === PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION &&
          refund.bookingId === input.bookingId
      )
      if (
        priorBookingCancellation &&
        priorBookingCancellation.operationKey !== input.operationKey
      ) {
        throw new StripeRefundInvariantError(
          "The booking cancellation refund policy was already fixed by its first attempt"
        )
      }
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
    const ryftOperationKey = buildPaymentOperationKey({
      type: "refund",
      studioId: payment.studioId,
      resourceId: payment.id,
      sequence: `${input.operationKey}:${attemptNumber}`,
    })
    const operationReservation = createPaymentOperationReservation({
      provider: scope.provider,
      accountScopeId: scope.accountScopeId,
      operationKey: ryftOperationKey,
      request: {
        paymentId: payment.id,
        amountMinor: input.amountMinor,
        currency,
        logicalOperationKey: input.operationKey,
        attemptNumber,
        source: input.source,
        bookingId: input.bookingId,
      },
    })
    const attempt = await tx.paymentRefund.create({
      data: {
        paymentId: payment.id,
        studioId: payment.studioId,
        bookingId: input.bookingId,
        operationKey: input.operationKey,
        attemptNumber,
        stripeIdempotencyKey,
        stripeProcessor: scope.stripeProcessor,
        stripeAccountScopeId: scope.accountScopeId,
        provider: scope.provider,
        providerAccountScopeId: scope.accountScopeId,
        amountMinor: input.amountMinor,
        currency,
        source: input.source,
        reason: input.reason,
        status: "REQUESTING",
      },
    })
    if (scope.provider === "RYFT") {
      const existingOperation = await tx.paymentOperation.findUnique({
        where: {
          provider_accountScopeId_operationKey: {
            provider: "RYFT",
            accountScopeId: scope.accountScopeId,
            operationKey: operationReservation.operationKey,
          },
        },
      })
      if (existingOperation) {
        assertPaymentOperationReplayMatches(
          existingOperation.requestFingerprint,
          operationReservation.requestFingerprint
        )
        if (existingOperation.paymentId !== payment.id) {
          throw new StripeRefundInvariantError(
            "Ryft refund operation belongs to a different payment"
          )
        }
      } else {
        await tx.paymentOperation.create({
          data: {
            provider: "RYFT",
            accountScopeId: scope.accountScopeId,
            operationKey: operationReservation.operationKey,
            type: "CREATE_REFUND",
            status: "RESERVED",
            requestFingerprint: operationReservation.requestFingerprint,
            amountMinor: input.amountMinor,
            currency: currency.toUpperCase(),
            studioId: payment.studioId,
            paymentId: payment.id,
            requestMetadata: {
              refundAttemptId: attempt.id,
              logicalOperationKey: input.operationKey,
              attemptNumber,
            },
          },
        })
      }
    }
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

  return db.$transaction(async (tx) => {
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
  attemptId: string
): Promise<PaymentRefundServiceResult> {
  return db.$transaction(async (tx) => {
    const initial = await tx.paymentRefund.findUnique({ where: { id: attemptId } })
    if (!initial) throw new StripeRefundInvariantError("Reserved refund attempt not found")
    await lockPayment(tx, initial.paymentId)
    const attempt = await tx.paymentRefund.findUnique({ where: { id: initial.id } })
    if (!attempt) throw new StripeRefundInvariantError("Reserved refund attempt disappeared")
    const aggregate = await recomputePaymentRefundCompatibility(tx, attempt.paymentId)
    return { attempt, aggregate, paymentId: attempt.paymentId }
  })
}

function ryftRefundOperationKey(
  payment: Pick<Payment, "id" | "studioId">,
  attempt: Pick<PaymentRefund, "operationKey" | "attemptNumber">
) {
  return buildPaymentOperationKey({
    type: "refund",
    studioId: payment.studioId,
    resourceId: payment.id,
    sequence: `${attempt.operationKey}:${attempt.attemptNumber}`,
  })
}

async function listAllRyftPaymentTransactions(input: {
  client: RyftClient
  paymentSessionId: string
  accountScopeId: string
}) {
  const transactions: RyftPaymentTransaction[] = []
  let startsAfter: string | undefined
  let pages = 0
  for (;;) {
    const page = await input.client.paymentSessions.listTransactions(
      input.paymentSessionId,
      { limit: 50, ...(startsAfter ? { startsAfter } : {}) },
      { accountId: input.accountScopeId }
    )
    pages += 1
    transactions.push(...page.items)
    if (!page.paginationToken) return transactions
    if (
      page.paginationToken === startsAfter ||
      pages >= 200 ||
      transactions.length >= 10_000
    ) {
      throw new StripeRefundInvariantError(
        "Ryft Payment Session transaction listing could not be paginated safely"
      )
    }
    startsAfter = page.paginationToken
  }
}

async function reconcileExactRyftPaymentRefundAttempt(input: {
  attemptId: string
  paymentSessionId: string
  accountScopeId: string
  transaction: RyftPaymentTransaction
  eventId?: string | null
  completedAt?: Date
}) {
  const snapshot = snapshotRyftRefundTransaction(
    input.transaction,
    input.completedAt || new Date()
  )
  if (
    input.transaction.paymentSessionId &&
    input.transaction.paymentSessionId !== input.paymentSessionId
  ) {
    throw new StripeRefundInvariantError(
      "Ryft refund transaction belongs to a different Payment Session"
    )
  }

  return db.$transaction(async (tx) => {
    const initial = await tx.paymentRefund.findUnique({ where: { id: input.attemptId } })
    if (!initial) throw new StripeRefundInvariantError("Ryft refund attempt not found")
    await lockPayment(tx, initial.paymentId)
    const attempt = await tx.paymentRefund.findUnique({ where: { id: input.attemptId } })
    const payment = await tx.payment.findUnique({ where: { id: initial.paymentId } })
    if (!attempt || !payment) {
      throw new StripeRefundInvariantError("Ryft refund payment or attempt disappeared")
    }
    if (
      payment.provider !== "RYFT" ||
      attempt.provider !== "RYFT" ||
      payment.providerAccountScopeId !== input.accountScopeId ||
      attempt.providerAccountScopeId !== input.accountScopeId ||
      payment.providerPaymentSessionId !== input.paymentSessionId
    ) {
      throw new StripeRefundInvariantError(
        "Ryft refund provider, account scope, or Payment Session does not match"
      )
    }
    if (
      attempt.providerRefundId &&
      attempt.providerRefundId !== snapshot.providerRefundId
    ) {
      throw new StripeRefundInvariantError(
        "Ryft refund attempt is already pinned to another transaction"
      )
    }
    if (
      attempt.amountMinor !== snapshot.amountMinor ||
      attempt.currency.toUpperCase() !== snapshot.currency ||
      requirePaymentCurrency(payment.currency).toUpperCase() !== snapshot.currency
    ) {
      throw new StripeRefundInvariantError(
        "Ryft refund amount or currency does not match the reserved attempt"
      )
    }

    const nextStatus = resolvePaymentRefundStatusTransition(attempt.status, snapshot.status)
    const reconciledAttempt = await tx.paymentRefund.update({
      where: { id: attempt.id },
      data: {
        providerRefundId: snapshot.providerRefundId,
        providerEventId: input.eventId || attempt.providerEventId,
        status: nextStatus,
        pendingReason: nextStatus === "PENDING" ? "provider_processing" : null,
        failureReason: nextStatus === "FAILED" ? snapshot.failureReason || "unknown" : null,
        completedAt: isTerminalPaymentRefundStatus(nextStatus)
          ? snapshot.completedAt || input.completedAt || new Date()
          : null,
      },
    })

    const providerOperationKey = ryftRefundOperationKey(payment, attempt)
    const operation = await tx.paymentOperation.findUnique({
      where: {
        provider_accountScopeId_operationKey: {
          provider: "RYFT",
          accountScopeId: input.accountScopeId,
          operationKey: providerOperationKey,
        },
      },
    })
    if (operation) {
      if (
        operation.paymentId !== payment.id ||
        (operation.providerResourceId &&
          operation.providerResourceId !== snapshot.providerRefundId)
      ) {
        throw new StripeRefundInvariantError(
          "Ryft refund operation is pinned to conflicting provider state"
        )
      }
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: {
          providerResourceId: snapshot.providerRefundId,
          status:
            nextStatus === "SUCCEEDED"
              ? "SUCCEEDED"
              : nextStatus === "FAILED"
                ? "TERMINAL_FAILED"
                : "IN_PROGRESS",
          completedAt: isTerminalPaymentRefundStatus(nextStatus)
            ? snapshot.completedAt || input.completedAt || new Date()
            : null,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorMessage: nextStatus === "FAILED" ? snapshot.failureReason : null,
          responseMetadata: {
            transactionStatus: input.transaction.status || null,
            transactionType: input.transaction.type || null,
          },
        },
      })
    }

    const aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
    return { attempt: reconciledAttempt, aggregate, paymentId: payment.id }
  })
}

async function recordRyftRefundRequestError(input: {
  attempt: PaymentRefund
  payment: Payment
  error: unknown
  definitive: boolean
}) {
  const message =
    (input.error instanceof Error ? input.error.message : "Unknown Ryft refund error").slice(
      0,
      1_000
    )
  await db.$transaction(async (tx) => {
    await lockPayment(tx, input.payment.id)
    const attempt = await tx.paymentRefund.findUnique({ where: { id: input.attempt.id } })
    if (!attempt || isTerminalPaymentRefundStatus(attempt.status)) return
    await tx.paymentRefund.update({
      where: { id: attempt.id },
      data: input.definitive
        ? {
            status: "FAILED",
            pendingReason: null,
            failureReason: message,
            completedAt: new Date(),
          }
        : {
            pendingReason: "ambiguous_transport_result",
            failureReason: message,
            completedAt: null,
          },
    })
    const operation = await tx.paymentOperation.findUnique({
      where: {
        provider_accountScopeId_operationKey: {
          provider: "RYFT",
          accountScopeId: requireNonEmpty(
            input.payment.providerAccountScopeId,
            "Ryft account scope"
          ),
          operationKey: ryftRefundOperationKey(input.payment, input.attempt),
        },
      },
    })
    if (operation) {
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: {
          status: input.definitive ? "TERMINAL_FAILED" : "RETRYABLE_FAILED",
          lastErrorMessage: message,
          completedAt: input.definitive ? new Date() : null,
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      })
    }
    await recomputePaymentRefundCompatibility(tx, input.payment.id)
  })
}

async function executeReservedRyftPaymentRefund(input: {
  attempt: PaymentRefund
  payment: Payment
  aggregate: PaymentRefundAggregate
}): Promise<PaymentRefundServiceResult> {
  const accountScopeId = requireNonEmpty(
    input.payment.providerAccountScopeId,
    "Ryft payment account scope"
  )
  const paymentSessionId = requireNonEmpty(
    input.payment.providerPaymentSessionId,
    "Ryft Payment Session id"
  )
  if (
    input.payment.provider !== "RYFT" ||
    input.attempt.provider !== "RYFT" ||
    input.attempt.providerAccountScopeId !== accountScopeId
  ) {
    throw new StripeRefundInvariantError("Ryft refund origin is not pinned consistently")
  }

  const client = createRyftClient()
  let requestPhase: "RETRIEVE" | "DISCOVERY" | "PREFLIGHT" | "CREATE" =
    input.attempt.providerRefundId ? "RETRIEVE" : "DISCOVERY"
  try {
    if (input.attempt.providerRefundId) {
      const transaction = await client.paymentSessions.getTransaction(
        paymentSessionId,
        input.attempt.providerRefundId,
        { accountId: accountScopeId }
      )
      return reconcileExactRyftPaymentRefundAttempt({
        attemptId: input.attempt.id,
        paymentSessionId,
        accountScopeId,
        transaction,
      })
    }

    const [session, transactions, refundRows, operation] = await Promise.all([
      client.paymentSessions.get(paymentSessionId, { accountId: accountScopeId }),
      listAllRyftPaymentTransactions({ client, paymentSessionId, accountScopeId }),
      db.paymentRefund.findMany({
        where: { paymentId: input.payment.id, provider: "RYFT" },
        select: { providerRefundId: true },
      }),
      db.paymentOperation.findUnique({
        where: {
          provider_accountScopeId_operationKey: {
            provider: "RYFT",
            accountScopeId,
            operationKey: ryftRefundOperationKey(input.payment, input.attempt),
          },
        },
      }),
    ])
    assertRyftRefundPaymentSession({
      session,
      expected: {
        id: paymentSessionId,
        amountMinor: requirePaymentAmountMinor(input.payment.amount),
        currency: requirePaymentCurrency(input.payment.currency),
      },
    })
    if (!operation || operation.paymentId !== input.payment.id) {
      throw new StripeRefundInvariantError("Ryft refund operation reservation is missing")
    }
    const discovered = selectRyftRefundReconciliationCandidate({
      transactions,
      amountMinor: input.attempt.amountMinor,
      currency: input.attempt.currency,
      requestedAt: input.attempt.requestedAt,
      knownProviderRefundIds: new Set(
        refundRows
          .map((row) => row.providerRefundId)
          .filter((value): value is string => Boolean(value))
      ),
    })
    if (discovered) {
      return reconcileExactRyftPaymentRefundAttempt({
        attemptId: input.attempt.id,
        paymentSessionId,
        accountScopeId,
        transaction: discovered,
      })
    }

    // Ryft's refund POST does not accept an idempotency key. Once a write was
    // attempted, an empty discovery result cannot prove it did not succeed.
    // Leave the operation ambiguous for webhook/manual reconciliation rather
    // than risking a second refund.
    if (operation.attemptCount > 0 || operation.status !== "RESERVED") {
      throw new PaymentRefundRequestError(
        "AMBIGUOUS_RESULT",
        input.attempt.id,
        "Ryft refund result is uncertain; no second provider write was issued"
      )
    }

    requestPhase = "PREFLIGHT"
    const observed = await loadPaymentRefundServiceResult(input.attempt.id)
    if (
      observed.attempt.status !== input.attempt.status ||
      observed.attempt.providerRefundId
    ) {
      return executeReservedPaymentRefund(input.attempt.id)
    }
    const claimed = await db.paymentOperation.updateMany({
      where: {
        id: operation.id,
        status: "RESERVED",
        attemptCount: 0,
        providerResourceId: null,
      },
      data: {
        status: "IN_PROGRESS",
        attemptCount: { increment: 1 },
        lastAttemptAt: new Date(),
      },
    })
    if (claimed.count !== 1) {
      throw new PaymentRefundRequestError(
        "AMBIGUOUS_RESULT",
        input.attempt.id,
        "Another worker owns this Ryft refund; no duplicate provider write was issued"
      )
    }

    requestPhase = "CREATE"
    const transaction = await client.paymentSessions.refund(
      paymentSessionId,
      { amount: input.attempt.amountMinor, reason: input.attempt.reason },
      { accountId: accountScopeId }
    )
    return reconcileExactRyftPaymentRefundAttempt({
      attemptId: input.attempt.id,
      paymentSessionId,
      accountScopeId,
      transaction,
    })
  } catch (error) {
    if (error instanceof PaymentRefundRequestError) throw error
    const definitive = requestPhase === "CREATE" && isDefinitiveRyftRefundFailure(error)
    await recordRyftRefundRequestError({
      attempt: input.attempt,
      payment: input.payment,
      error,
      definitive,
    })
    throw new PaymentRefundRequestError(
      definitive ? "DEFINITIVE_FAILURE" : "AMBIGUOUS_RESULT",
      input.attempt.id,
      definitive
        ? "Ryft rejected the refund request"
        : "Ryft refund result is uncertain; retry only reconciles and will not issue a blind second write",
      { cause: error }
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

  if (reservation.payment.provider === "RYFT") {
    return executeReservedRyftPaymentRefund(reservation)
  }
  if (reservation.payment.provider !== "STRIPE" || reservation.attempt.provider !== "STRIPE") {
    throw new StripeRefundInvariantError(
      "Refund provider does not match the immutable payment origin"
    )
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

async function createOrFindExternalRyftRefundAttempt(input: {
  payment: Payment
  accountScopeId: string
  snapshot: RyftRefundSnapshot
  eventId: string
  eventCreatedAt: Date
}) {
  return db.$transaction(async (tx) => {
    await lockPayment(tx, input.payment.id)
    const payment = await tx.payment.findUnique({ where: { id: input.payment.id } })
    if (
      !payment ||
      payment.provider !== "RYFT" ||
      payment.providerAccountScopeId !== input.accountScopeId
    ) {
      throw new StripeRefundInvariantError(
        "External Ryft refund scope does not match its payment"
      )
    }
    const existing = await tx.paymentRefund.findFirst({
      where: {
        provider: "RYFT",
        providerAccountScopeId: input.accountScopeId,
        providerRefundId: input.snapshot.providerRefundId,
      },
    })
    if (existing) return existing

    const refunds = await tx.paymentRefund.findMany({ where: { paymentId: payment.id } })
    const aggregate = deriveRefundAggregateForPayment(payment, refunds)
    if (input.snapshot.status !== "FAILED") {
      assertPaymentRefundCapacity(aggregate, input.snapshot.amountMinor)
    }
    return tx.paymentRefund.create({
      data: {
        paymentId: payment.id,
        studioId: payment.studioId,
        operationKey: `ryft-external:${input.snapshot.providerRefundId}`,
        attemptNumber: 1,
        // Legacy non-null column retained for schema compatibility only. Ryft
        // never sends or consumes this value as an idempotency key.
        stripeIdempotencyKey: `ryft-existing:${input.snapshot.providerRefundId}`,
        stripeProcessor: "PRIMARY",
        stripeAccountScopeId: input.accountScopeId,
        provider: "RYFT",
        providerAccountScopeId: input.accountScopeId,
        providerRefundId: input.snapshot.providerRefundId,
        providerEventId: input.eventId,
        amountMinor: input.snapshot.amountMinor,
        currency: input.snapshot.currency.toLowerCase(),
        source: PAYMENT_REFUND_SOURCE_RYFT_EXTERNAL,
        reason: "Discovered from Ryft refund transaction reconciliation",
        status: "REQUESTING",
        requestedAt: input.snapshot.createdAt || input.eventCreatedAt,
      },
    })
  })
}

/**
 * Reconcile every provider refund transaction for one immutable Ryft Payment
 * Session. This is called by the asynchronous webhook projection worker and is
 * also safe to invoke from an operator reconciliation job.
 */
export async function reconcileRyftRefundEvent(input: {
  accountScopeId: string
  paymentSessionId: string
  eventId: string
  eventCreatedAt: Date
}) {
  const accountScopeId = requireNonEmpty(input.accountScopeId, "Ryft account scope")
  const paymentSessionId = requireNonEmpty(
    input.paymentSessionId,
    "Ryft Payment Session id"
  )
  const payment = await db.payment.findFirst({
    where: {
      provider: "RYFT",
      providerAccountScopeId: accountScopeId,
      providerPaymentSessionId: paymentSessionId,
    },
  })
  if (!payment) return { ignored: true as const, reason: "payment_not_found" as const }

  const client = createRyftClient()
  const [session, transactions] = await Promise.all([
    client.paymentSessions.get(paymentSessionId, { accountId: accountScopeId }),
    listAllRyftPaymentTransactions({ client, paymentSessionId, accountScopeId }),
  ])
  assertRyftRefundPaymentSession({
    session,
    expected: {
      id: paymentSessionId,
      amountMinor: requirePaymentAmountMinor(payment.amount),
      currency: requirePaymentCurrency(payment.currency),
    },
  })

  const refundTransactions = transactions
    .filter((transaction) => String(transaction.type || "").toLowerCase() === "refund")
    .sort(
      (left, right) =>
        Number(left.createdTimestamp || 0) - Number(right.createdTimestamp || 0)
    )
  for (const transaction of refundTransactions) {
    const snapshot = snapshotRyftRefundTransaction(transaction, input.eventCreatedAt)
    let attempt = await db.paymentRefund.findFirst({
      where: {
        paymentId: payment.id,
        provider: "RYFT",
        providerAccountScopeId: accountScopeId,
        providerRefundId: snapshot.providerRefundId,
      },
    })
    if (!attempt) {
      const candidates = await db.paymentRefund.findMany({
        where: {
          paymentId: payment.id,
          provider: "RYFT",
          providerAccountScopeId: accountScopeId,
          providerRefundId: null,
          amountMinor: snapshot.amountMinor,
          currency: snapshot.currency.toLowerCase(),
          status: { in: ["REQUESTING", "PENDING", "REQUIRES_ACTION"] },
          ...(snapshot.createdAt
            ? { requestedAt: { lte: new Date(snapshot.createdAt.getTime() + 5_000) } }
            : {}),
        },
        orderBy: { requestedAt: "asc" },
      })
      if (candidates.length > 1) {
        throw new StripeRefundInvariantError(
          "Ryft refund transaction matches multiple unpinned local attempts"
        )
      }
      attempt =
        candidates[0] ||
        (await createOrFindExternalRyftRefundAttempt({
          payment,
          accountScopeId,
          snapshot,
          eventId: input.eventId,
          eventCreatedAt: input.eventCreatedAt,
        }))
    }
    await reconcileExactRyftPaymentRefundAttempt({
      attemptId: attempt.id,
      paymentSessionId,
      accountScopeId,
      transaction,
      eventId: input.eventId,
      completedAt: input.eventCreatedAt,
    })
  }

  const result = await db.$transaction(async (tx) => {
    await lockPayment(tx, payment.id)
    const aggregate = await recomputePaymentRefundCompatibility(tx, payment.id)
    return aggregate
  })
  const providerRefundedAmount = session.refundedAmount ?? 0
  if (
    !Number.isSafeInteger(providerRefundedAmount) ||
    providerRefundedAmount !== result.succeededAmountMinor
  ) {
    throw new StripeRefundInvariantError(
      "Ryft provider refund aggregate does not match the local succeeded refund ledger"
    )
  }
  return {
    ignored: false as const,
    paymentId: payment.id,
    aggregate: result,
    transactionCount: refundTransactions.length,
  }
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
        provider: "STRIPE",
        providerAccountScopeId: input.accountScopeId,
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

  return {
    ignored: false as const,
    paymentId: payment.id,
    aggregate,
    fullyRefunded: aggregate.succeededAmountMinor >= requirePaymentAmountMinor(payment.amount),
  }
}
