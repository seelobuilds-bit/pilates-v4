import type { Payment, Prisma } from "@prisma/client"
import { normalizeCurrencyCode } from "./currency-minor-units"
import {
  buildPaymentOperationKey,
  createPaymentOperationReservation,
  type JsonValue,
} from "./payments/operations"
import { PAYMENT_PROVIDER_RYFT } from "./payments/provider"
import { ryftPaymentSessionPaymentMethodId } from "./ryft/payment-method"
import type {
  RyftPaymentSession,
  RyftPaymentType,
  RyftRebillingDetail,
} from "./ryft/types"

export type StoredCredentialUsage = "RECURRING" | "UNSCHEDULED"

export type RyftCheckoutContext = Record<string, unknown> & {
  kind: string
  /** Authority established by this initial customer-initiated payment. */
  storedCredentialUsage?: StoredCredentialUsage | null
  /** Existing authority that may fund this otherwise one-time checkout. */
  savedCredentialUsage?: StoredCredentialUsage | null
  consentSource?: string | null
  requiresStoredCredential?: boolean
}

export class RyftPaymentOperationError extends Error {
  readonly code: string
  readonly ambiguous: boolean

  constructor(message: string, code: string, ambiguous = false) {
    super(message)
    this.name = "RyftPaymentOperationError"
    this.code = code
    this.ambiguous = ambiguous
  }
}

export function assertRyftPaymentAmount(amountMinor: number) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 30) {
    throw new RyftPaymentOperationError(
      "Ryft payment amount must be at least 30 minor currency units",
      "RYFT_AMOUNT_INVALID"
    )
  }
}

export function buildRyftInitialRecurringDetail(input: {
  intervalStart: Date
  intervalEnd: Date
  amountVariance?: "Fixed" | "Variable"
}): RyftRebillingDetail {
  const start = input.intervalStart.getTime()
  const end = input.intervalEnd.getTime()
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    throw new RyftPaymentOperationError(
      "The Ryft recurring billing interval is invalid",
      "RYFT_REBILLING_DETAIL_INVALID"
    )
  }
  const numberOfDaysBetweenPayments = Math.max(
    1,
    Math.round((end - start) / 86_400_000)
  )
  if (numberOfDaysBetweenPayments > 9_999) {
    throw new RyftPaymentOperationError(
      "The Ryft recurring billing interval exceeds the supported maximum",
      "RYFT_REBILLING_DETAIL_INVALID"
    )
  }
  return {
    amountVariance: input.amountVariance || "Fixed",
    numberOfDaysBetweenPayments,
    currentPaymentNumber: 1,
  }
}

export function assertRyftRebillingDetail(
  paymentType: RyftPaymentType,
  detail: RyftRebillingDetail | null | undefined
) {
  if (paymentType === "Recurring" && !detail) {
    throw new RyftPaymentOperationError(
      "Recurring Ryft payments require rebilling details",
      "RYFT_REBILLING_DETAIL_REQUIRED"
    )
  }
  if (!detail) return
  if (
    !Number.isSafeInteger(detail.numberOfDaysBetweenPayments) ||
    detail.numberOfDaysBetweenPayments < 1 ||
    detail.numberOfDaysBetweenPayments > 9_999 ||
    (detail.amountVariance !== undefined &&
      detail.amountVariance !== "Fixed" &&
      detail.amountVariance !== "Variable") ||
    (detail.totalNumberOfPayments != null &&
      (!Number.isSafeInteger(detail.totalNumberOfPayments) ||
        detail.totalNumberOfPayments < 2 ||
        detail.totalNumberOfPayments > 9_999)) ||
    (detail.currentPaymentNumber != null &&
      (!Number.isSafeInteger(detail.currentPaymentNumber) ||
        detail.currentPaymentNumber < 1 ||
        detail.currentPaymentNumber > 9_999)) ||
    (detail.expiry != null &&
      (!Number.isSafeInteger(detail.expiry) || detail.expiry <= 0))
  ) {
    throw new RyftPaymentOperationError(
      "The Ryft rebilling details are invalid",
      "RYFT_REBILLING_DETAIL_INVALID"
    )
  }
}

/**
 * Keep initial credential establishment separate from using an existing saved
 * credential. A Standard CIT may consume existing Unscheduled authority, but
 * it can never create new merchant-initiated transaction authority.
 */
export function assertRyftStoredCredentialContext(
  paymentType: RyftPaymentType,
  context: RyftCheckoutContext
) {
  const initialUsage = context.storedCredentialUsage
  const savedUsage = context.savedCredentialUsage
  const consentSource =
    typeof context.consentSource === "string" ? context.consentSource.trim() : ""

  if (paymentType === "Standard") {
    if (initialUsage || context.requiresStoredCredential === true || consentSource) {
      throw new RyftPaymentOperationError(
        "A Standard Ryft payment cannot establish merchant-initiated charging authority",
        "RYFT_STORED_CREDENTIAL_TYPE_INVALID"
      )
    }
    if (savedUsage != null && savedUsage !== "UNSCHEDULED") {
      throw new RyftPaymentOperationError(
        "A Standard Ryft payment may use only existing unscheduled charging authority",
        "RYFT_SAVED_CREDENTIAL_USAGE_INVALID"
      )
    }
    return
  }

  const requiredUsage: StoredCredentialUsage =
    paymentType === "Recurring" ? "RECURRING" : "UNSCHEDULED"
  if (
    initialUsage !== requiredUsage ||
    context.requiresStoredCredential !== true
  ) {
    throw new RyftPaymentOperationError(
      paymentType === "Recurring"
        ? "Recurring Ryft payments require explicit recurring storage consent"
        : "Initial unscheduled Ryft payments require explicit storage consent",
      paymentType === "Recurring"
        ? "RYFT_RECURRING_CONSENT_REQUIRED"
        : "RYFT_UNSCHEDULED_CONSENT_REQUIRED"
    )
  }
  if (!consentSource) {
    throw new RyftPaymentOperationError(
      "Stored-credential checkout consent evidence is required",
      "RYFT_CONSENT_SOURCE_REQUIRED"
    )
  }
  if (savedUsage != null) {
    throw new RyftPaymentOperationError(
      "A new recurring or auto-renew agreement must use an initial customer-initiated payment",
      "RYFT_INITIAL_CIT_REQUIRED"
    )
  }
}

export function readRyftCheckoutContext(value: unknown): RyftCheckoutContext {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("kind" in value) ||
    typeof value.kind !== "string" ||
    !value.kind.trim()
  ) {
    throw new RyftPaymentOperationError(
      "The local Ryft checkout context is missing or invalid",
      "RYFT_CONTEXT_INVALID"
    )
  }
  return value as RyftCheckoutContext
}

export function normalizeRyftCheckoutContext(value: unknown): RyftCheckoutContext {
  let normalized: unknown
  try {
    const serialized = JSON.stringify(value)
    if (!serialized) throw new Error("empty JSON")
    normalized = JSON.parse(serialized) as unknown
  } catch {
    throw new RyftPaymentOperationError(
      "Ryft checkout context must contain only JSON-safe values",
      "RYFT_CONTEXT_INVALID"
    )
  }
  return readRyftCheckoutContext(normalized)
}

export function assertRyftConfirmationMatches(input: {
  session: Pick<RyftPaymentSession, "id" | "amount" | "currency" | "metadata">
  payment: Pick<Payment, "id" | "amount" | "currency">
  paymentSessionId: string
  studioId: string
  clientId: string
  contextKind: string
}) {
  if (
    input.session.id !== input.paymentSessionId ||
    input.session.amount !== Math.trunc(input.payment.amount) ||
    normalizeCurrencyCode(input.session.currency) !==
      normalizeCurrencyCode(input.payment.currency) ||
    input.session.metadata?.localPaymentId !== input.payment.id ||
    input.session.metadata?.studioId !== input.studioId ||
    input.session.metadata?.clientId !== input.clientId ||
    input.session.metadata?.contextKind !== input.contextKind
  ) {
    throw new RyftPaymentOperationError(
      "The confirmed Ryft amount, currency, account or metadata does not match the local payment",
      "RYFT_CONFIRMATION_MISMATCH"
    )
  }
}

/**
 * A saved-card retry may reuse only the exact Unscheduled Payment Session that
 * was created for this local payment. In particular, a Standard card-entry
 * session is not interchangeable with a merchant-initiated saved-card charge.
 */
export function assertRyftSavedMethodSessionMatches(input: {
  session: RyftPaymentSession
  payment: Pick<Payment, "id" | "amount" | "currency">
  paymentSessionId: string
  studioId: string
  clientId: string
  contextKind: string
  providerCustomerId: string
  providerPaymentMethodId: string
  previousPaymentSessionId: string
}) {
  assertRyftConfirmationMatches(input)
  if (
    input.session.paymentType !== "Unscheduled" ||
    input.session.previousPayment?.id !== input.previousPaymentSessionId ||
    input.session.customerDetails?.id !== input.providerCustomerId ||
    ryftPaymentSessionPaymentMethodId(input.session.paymentMethod) !==
      input.providerPaymentMethodId ||
    (input.session.captureFlow != null &&
      input.session.captureFlow !== "Automatic")
  ) {
    throw new RyftPaymentOperationError(
      "The existing Ryft Payment Session is not the exact unscheduled saved-card charge reserved for this payment",
      "RYFT_SAVED_METHOD_SESSION_INCOMPATIBLE"
    )
  }
}

export function createRyftSessionFingerprintInput(input: {
  paymentId: string
  studioId: string
  clientId: string
  accountScopeId: string
  amountMinor: number
  currency: string
  paymentType: RyftPaymentType
  rebillingDetail?: RyftRebillingDetail | null
  checkoutContext: RyftCheckoutContext
}) {
  return {
    paymentId: input.paymentId,
    studioId: input.studioId,
    clientId: input.clientId,
    accountScopeId: input.accountScopeId,
    amountMinor: input.amountMinor,
    currency: normalizeCurrencyCode(input.currency),
    paymentType: input.paymentType,
    rebillingDetail: input.rebillingDetail || null,
    checkoutContext: input.checkoutContext,
  } as JsonValue
}

export function buildRyftCreatePaymentOperationReservation(input: {
  paymentId: string
  studioId: string
  clientId: string
  accountScopeId: string
  amountMinor: number
  currency: string
  paymentType?: RyftPaymentType
  rebillingDetail?: RyftRebillingDetail | null
  checkoutContext: RyftCheckoutContext
}) {
  assertRyftPaymentAmount(input.amountMinor)
  const paymentType = input.paymentType || "Standard"
  assertRyftRebillingDetail(paymentType, input.rebillingDetail)
  const checkoutContext = normalizeRyftCheckoutContext(input.checkoutContext)
  assertRyftStoredCredentialContext(paymentType, checkoutContext)
  const operationKey = buildPaymentOperationKey({
    type: "create-payment",
    studioId: input.studioId,
    resourceId: input.paymentId,
  })
  const request = createRyftSessionFingerprintInput({
    ...input,
    paymentType,
    checkoutContext,
  })
  const reservation = createPaymentOperationReservation({
    provider: PAYMENT_PROVIDER_RYFT,
    accountScopeId: input.accountScopeId,
    operationKey,
    request,
  })
  return {
    operationKey,
    requestFingerprint: reservation.requestFingerprint,
    requestMetadata: request as Prisma.InputJsonValue,
  }
}
