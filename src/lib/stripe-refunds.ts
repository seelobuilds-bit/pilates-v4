import { createHash } from "node:crypto"
import type Stripe from "stripe"
import {
  getStripeRequestOptions,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
  type StripeProcessor,
  type StripeRuntime,
} from "./stripe-payment-processor"

export const PAYMENT_REFUND_LIFECYCLE_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
  "FAILED",
  "CANCELED",
] as const

export const PAYMENT_REFUND_SOURCE_LEGACY_BASELINE = "LEGACY_BASELINE" as const
export const LEGACY_PAYMENT_REFUND_BASELINE_OPERATION_KEY = "legacy-refund-baseline" as const

export type PaymentRefundLifecycleStatus =
  (typeof PAYMENT_REFUND_LIFECYCLE_STATUSES)[number]

export type PaymentRefundAggregateStatus =
  | "SUCCEEDED"
  | "PARTIALLY_REFUNDED"
  | "REFUNDED"

export type PaymentRefundAggregateRow = {
  operationKey: string
  attemptNumber: number
  amountMinor: number
  status: PaymentRefundLifecycleStatus
}

export type LegacyPaymentRefundBaselineRow = PaymentRefundAggregateRow & {
  operationKey: typeof LEGACY_PAYMENT_REFUND_BASELINE_OPERATION_KEY
  attemptNumber: 1
  status: "SUCCEEDED"
  source: typeof PAYMENT_REFUND_SOURCE_LEGACY_BASELINE
}

export type PaymentRefundAggregate = {
  paymentAmountMinor: number
  succeededAmountMinor: number
  inFlightAmountMinor: number
  failedAmountMinor: number
  canceledAmountMinor: number
  remainingUnreservedAmountMinor: number
  overCommittedAmountMinor: number
  paymentStatus: PaymentRefundAggregateStatus
}

export type PinnedRefundScope = {
  processor: StripeProcessor
  accountScopeId: string
}

export type StripeRefundLifecycleSnapshot = {
  stripeRefundId: string
  amountMinor: number
  currency: string
  status: Exclude<PaymentRefundLifecycleStatus, "REQUESTING">
  pendingReason: string | null
  failureReason: string | null
  completedAt: Date | null
}

const TERMINAL_REFUND_STATUSES = new Set<PaymentRefundLifecycleStatus>([
  "SUCCEEDED",
  "FAILED",
  "CANCELED",
])

const IN_FLIGHT_REFUND_STATUSES = new Set<PaymentRefundLifecycleStatus>([
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
])

export class StripeRefundInvariantError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StripeRefundInvariantError"
  }
}

export class LegacyPaymentRefundScopeMissingError extends StripeRefundInvariantError {
  readonly code = "LEGACY_PAYMENT_SCOPE_MISSING"

  constructor() {
    super(
      "The payment does not have a verified Stripe account scope; verify and backfill it before refunding"
    )
    this.name = "LegacyPaymentRefundScopeMissingError"
  }
}

function requireNonEmpty(value: string | null | undefined, label: string) {
  const normalized = String(value || "").trim()
  if (!normalized) {
    throw new StripeRefundInvariantError(`${label} is required`)
  }
  return normalized
}

function requireMinorAmount(value: number, label: string, allowZero = false) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new StripeRefundInvariantError(
      `${label} must be ${allowZero ? "a non-negative" : "a positive"} integer in minor units`
    )
  }
  return value
}

export function normalizeStripeRefundLifecycleStatus(
  value: unknown
): Exclude<PaymentRefundLifecycleStatus, "REQUESTING"> {
  switch (String(value || "").trim().toLowerCase()) {
    case "succeeded":
      return "SUCCEEDED"
    case "failed":
      return "FAILED"
    case "canceled":
    case "cancelled":
      return "CANCELED"
    case "requires_action":
      return "REQUIRES_ACTION"
    case "pending":
    default:
      // A missing or newly introduced Stripe status must reserve capacity and
      // await reconciliation rather than being treated as money returned.
      return "PENDING"
  }
}

export function isTerminalPaymentRefundStatus(status: PaymentRefundLifecycleStatus) {
  return TERMINAL_REFUND_STATUSES.has(status)
}

export function canTransitionPaymentRefundStatus(
  current: PaymentRefundLifecycleStatus,
  next: PaymentRefundLifecycleStatus
) {
  if (current === next) return true
  if (isTerminalPaymentRefundStatus(current)) return false
  if (current === "REQUESTING") return true
  return next !== "REQUESTING"
}

export function resolvePaymentRefundStatusTransition(
  current: PaymentRefundLifecycleStatus,
  next: PaymentRefundLifecycleStatus
) {
  return canTransitionPaymentRefundStatus(current, next) ? next : current
}

export function derivePaymentRefundAggregate(
  paymentAmountMinor: number,
  refunds: PaymentRefundAggregateRow[]
): PaymentRefundAggregate {
  requireMinorAmount(paymentAmountMinor, "paymentAmountMinor", true)

  const attemptKeys = new Set<string>()
  const succeededOperations = new Set<string>()
  let succeededAmountMinor = 0
  let inFlightAmountMinor = 0
  let failedAmountMinor = 0
  let canceledAmountMinor = 0

  for (const refund of refunds) {
    const operationKey = requireNonEmpty(refund.operationKey, "refund operationKey")
    const attemptNumber = requireMinorAmount(refund.attemptNumber, "refund attemptNumber")
    const attemptKey = `${operationKey}:${attemptNumber}`
    if (attemptKeys.has(attemptKey)) {
      throw new StripeRefundInvariantError(
        `Duplicate refund operation attempt in aggregate: ${attemptKey}`
      )
    }
    attemptKeys.add(attemptKey)

    const amountMinor = requireMinorAmount(refund.amountMinor, "refund amountMinor")
    if (refund.status === "SUCCEEDED") {
      if (succeededOperations.has(operationKey)) {
        throw new StripeRefundInvariantError(
          `Multiple succeeded refund attempts for operation: ${operationKey}`
        )
      }
      succeededOperations.add(operationKey)
      succeededAmountMinor += amountMinor
    }
    else if (IN_FLIGHT_REFUND_STATUSES.has(refund.status)) inFlightAmountMinor += amountMinor
    else if (refund.status === "FAILED") failedAmountMinor += amountMinor
    else if (refund.status === "CANCELED") canceledAmountMinor += amountMinor
  }

  const committedAmountMinor = succeededAmountMinor + inFlightAmountMinor
  const overCommittedAmountMinor = Math.max(0, committedAmountMinor - paymentAmountMinor)
  const remainingUnreservedAmountMinor = Math.max(0, paymentAmountMinor - committedAmountMinor)
  const paymentStatus: PaymentRefundAggregateStatus =
    succeededAmountMinor <= 0
      ? "SUCCEEDED"
      : succeededAmountMinor >= paymentAmountMinor
        ? "REFUNDED"
        : "PARTIALLY_REFUNDED"

  return {
    paymentAmountMinor,
    succeededAmountMinor,
    inFlightAmountMinor,
    failedAmountMinor,
    canceledAmountMinor,
    remainingUnreservedAmountMinor,
    overCommittedAmountMinor,
    paymentStatus,
  }
}

export function buildLegacyPaymentRefundBaselineRow(
  amountMinor: number
): LegacyPaymentRefundBaselineRow {
  return {
    operationKey: LEGACY_PAYMENT_REFUND_BASELINE_OPERATION_KEY,
    attemptNumber: 1,
    amountMinor: requireMinorAmount(amountMinor, "legacy refunded amountMinor"),
    status: "SUCCEEDED",
    source: PAYMENT_REFUND_SOURCE_LEGACY_BASELINE,
  }
}

export function assertPaymentRefundCapacity(
  aggregate: PaymentRefundAggregate,
  requestedAmountMinor: number
) {
  requireMinorAmount(requestedAmountMinor, "requestedAmountMinor")
  if (aggregate.overCommittedAmountMinor > 0) {
    throw new StripeRefundInvariantError("Existing refund operations exceed the payment amount")
  }
  if (requestedAmountMinor > aggregate.remainingUnreservedAmountMinor) {
    throw new StripeRefundInvariantError("Refund amount exceeds the unreserved payment amount")
  }
}

export function buildBookingCancellationRefundOperationKey(
  bookingId: string,
  policyFingerprint: string
) {
  const normalizedBookingId = requireNonEmpty(bookingId, "bookingId")
  const normalizedPolicy = requireNonEmpty(policyFingerprint, "policyFingerprint")
  const policyHash = createHash("sha256").update(normalizedPolicy).digest("hex").slice(0, 16)
  return `booking-cancel:${normalizedBookingId}:${policyHash}`
}

export function buildStripeRefundIdempotencyKey(
  paymentId: string,
  operationKey: string,
  attemptNumber = 1
) {
  const normalizedPaymentId = requireNonEmpty(paymentId, "paymentId")
  const normalizedOperationKey = requireNonEmpty(operationKey, "operationKey")
  requireMinorAmount(attemptNumber, "attemptNumber")
  const operationHash = createHash("sha256")
    .update(normalizedOperationKey)
    .digest("hex")
    .slice(0, 32)
  return `refund:${normalizedPaymentId}:${attemptNumber}:${operationHash}`
}

export function requirePinnedPaymentRefundScope(payment: {
  stripeProcessor: unknown
  stripeConnectedAccountId: string | null | undefined
}): PinnedRefundScope {
  const processor =
    payment.stripeProcessor === STRIPE_PROCESSOR_BACKUP
      ? STRIPE_PROCESSOR_BACKUP
      : payment.stripeProcessor === STRIPE_PROCESSOR_PRIMARY
        ? STRIPE_PROCESSOR_PRIMARY
        : null

  if (!processor) {
    throw new StripeRefundInvariantError("Payment Stripe processor is invalid")
  }

  const accountScopeId = String(payment.stripeConnectedAccountId || "").trim()
  if (!accountScopeId) {
    throw new LegacyPaymentRefundScopeMissingError()
  }

  return { processor, accountScopeId }
}

export function assertPaymentRefundScopeMatches(
  expected: PinnedRefundScope,
  actual: PinnedRefundScope
) {
  if (
    expected.processor !== actual.processor ||
    expected.accountScopeId !== actual.accountScopeId
  ) {
    throw new StripeRefundInvariantError(
      "Refund processor/account scope does not match the payment that owns it"
    )
  }
}

export function snapshotStripeRefundLifecycle(
  refund: Pick<
    Stripe.Refund,
    "id" | "amount" | "currency" | "status" | "pending_reason" | "failure_reason"
  >,
  now = new Date()
): StripeRefundLifecycleSnapshot {
  const status = normalizeStripeRefundLifecycleStatus(refund.status)
  const amountMinor = requireMinorAmount(refund.amount, "Stripe refund amount")
  const currency = String(refund.currency ?? "").trim().toLowerCase()
  if (!/^[a-z]{3}$/.test(currency)) {
    throw new StripeRefundInvariantError("Stripe refund currency is invalid")
  }

  return {
    stripeRefundId: requireNonEmpty(refund.id, "Stripe refund id"),
    amountMinor,
    currency,
    status,
    pendingReason:
      status === "PENDING" && refund.pending_reason
        ? String(refund.pending_reason)
        : null,
    failureReason:
      status === "FAILED"
        ? String(refund.failure_reason || "unknown")
        : null,
    completedAt: isTerminalPaymentRefundStatus(status) ? now : null,
  }
}

export async function createStripeRefundForRuntime(input: {
  runtime: StripeRuntime
  paymentIntentId: string
  amountMinor?: number
  stripeIdempotencyKey: string
  metadata?: Record<string, string>
}) {
  const paymentIntentId = requireNonEmpty(input.paymentIntentId, "paymentIntentId")
  const stripeIdempotencyKey = requireNonEmpty(
    input.stripeIdempotencyKey,
    "stripeIdempotencyKey"
  )
  const params: Stripe.RefundCreateParams = {
    payment_intent: paymentIntentId,
    ...(input.amountMinor === undefined
      ? {}
      : { amount: requireMinorAmount(input.amountMinor, "amountMinor") }),
    ...(input.metadata ? { metadata: input.metadata } : {}),
  }

  return input.runtime.stripe.refunds.create(
    params,
    getStripeRequestOptions(input.runtime, { idempotencyKey: stripeIdempotencyKey })
  )
}

export async function retrieveStripeRefundForRuntime(
  runtime: StripeRuntime,
  stripeRefundId: string
) {
  return runtime.stripe.refunds.retrieve(
    requireNonEmpty(stripeRefundId, "stripeRefundId"),
    getStripeRequestOptions(runtime)
  )
}
