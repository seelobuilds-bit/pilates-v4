import type { Prisma } from "@prisma/client"
import { normalizeCurrencyCode } from "./currency-minor-units"
import {
  buildPaymentOperationKey,
  createPaymentOperationReservation,
} from "./payments/operations"
import type { RyftRebillingDetail } from "./ryft/types"
import {
  requiredStoredPaymentText as requiredText,
  StoredPaymentAuthorityError,
  type ProviderStoredCredentialUsage,
} from "./ryft-stored-payment-authority"

function requiredAmount(value: number) {
  if (!Number.isSafeInteger(value) || value < 30) {
    throw new StoredPaymentAuthorityError(
      "Ryft off-session amount must be an integer of at least 30 minor units"
    )
  }
  return value
}

export type ChargeRyftStoredPaymentMethodInput = {
  paymentId: string
  operationKey: string
  studioId: string
  clientId: string
  accountScopeId: string
  providerCustomerId: string
  providerPaymentMethodId: string
  initialProviderPaymentId: string
  usage: ProviderStoredCredentialUsage
  amountMinor: number
  currency: string
  description: string
  rebillingDetail?: RyftRebillingDetail
  checkoutContext?: Prisma.InputJsonValue
}

export function normalizeRyftStoredPaymentChargeInput(
  input: ChargeRyftStoredPaymentMethodInput
) {
  const normalized = {
    ...input,
    paymentId: requiredText(input.paymentId, "paymentId"),
    operationKey: requiredText(input.operationKey, "operationKey"),
    studioId: requiredText(input.studioId, "studioId"),
    clientId: requiredText(input.clientId, "clientId"),
    accountScopeId: requiredText(input.accountScopeId, "Ryft account scope"),
    providerCustomerId: requiredText(input.providerCustomerId, "Ryft customer id"),
    providerPaymentMethodId: requiredText(
      input.providerPaymentMethodId,
      "Ryft payment method id"
    ),
    initialProviderPaymentId: requiredText(
      input.initialProviderPaymentId,
      "initial Ryft Payment Session id"
    ),
    description: requiredText(input.description, "description"),
    amountMinor: requiredAmount(input.amountMinor),
    currency: normalizeCurrencyCode(requiredText(input.currency, "currency")),
  }
  if (!/^[a-z]{3}$/.test(normalized.currency)) {
    throw new StoredPaymentAuthorityError(
      "Ryft off-session currency must be a three-letter ISO code"
    )
  }
  if (normalized.usage !== "RECURRING" && normalized.usage !== "UNSCHEDULED") {
    throw new StoredPaymentAuthorityError("Ryft stored-payment usage is invalid")
  }
  if (normalized.usage === "RECURRING" && !normalized.rebillingDetail) {
    throw new StoredPaymentAuthorityError("Recurring Ryft charges require rebillingDetail")
  }
  if (
    normalized.rebillingDetail &&
    (!Number.isSafeInteger(normalized.rebillingDetail.numberOfDaysBetweenPayments) ||
      normalized.rebillingDetail.numberOfDaysBetweenPayments <= 0)
  ) {
    throw new StoredPaymentAuthorityError(
      "Ryft rebilling cadence must be a positive whole number of days"
    )
  }
  return normalized
}

/**
 * Build the exact durable operation row for a Ryft stored-method charge.
 * Callers that also create a booking/order/payment can insert this object in
 * the same database transaction; chargeRyftStoredPaymentMethod consumes the
 * identical reservation and verifies its fingerprint before any provider I/O.
 */
export function buildRyftStoredPaymentOperationReservation(
  input: ChargeRyftStoredPaymentMethodInput
) {
  const normalized = normalizeRyftStoredPaymentChargeInput(input)
  const rebillingDetail = normalized.rebillingDetail
    ? {
        amountVariance: normalized.rebillingDetail.amountVariance || null,
        numberOfDaysBetweenPayments:
          normalized.rebillingDetail.numberOfDaysBetweenPayments,
        totalNumberOfPayments: normalized.rebillingDetail.totalNumberOfPayments ?? null,
        currentPaymentNumber: normalized.rebillingDetail.currentPaymentNumber ?? null,
        expiry: normalized.rebillingDetail.expiry ?? null,
      }
    : null
  const operationKey = buildPaymentOperationKey({
    type: normalized.usage === "RECURRING" ? "recurring-charge" : "stored-charge",
    studioId: normalized.studioId,
    resourceId: normalized.paymentId,
    sequence: normalized.operationKey,
  })
  const reservation = createPaymentOperationReservation({
    provider: "RYFT",
    accountScopeId: normalized.accountScopeId,
    operationKey,
    request: {
      paymentId: normalized.paymentId,
      studioId: normalized.studioId,
      clientId: normalized.clientId,
      accountScopeId: normalized.accountScopeId,
      providerCustomerId: normalized.providerCustomerId,
      providerPaymentMethodId: normalized.providerPaymentMethodId,
      initialProviderPaymentId: normalized.initialProviderPaymentId,
      usage: normalized.usage,
      amountMinor: normalized.amountMinor,
      currency: normalized.currency,
      rebillingDetail,
    },
  })
  return {
    provider: "RYFT" as const,
    accountScopeId: normalized.accountScopeId,
    operationKey: reservation.operationKey,
    type: "CHARGE_SAVED_METHOD" as const,
    status: "RESERVED" as const,
    requestFingerprint: reservation.requestFingerprint,
    amountMinor: normalized.amountMinor,
    currency: normalized.currency.toUpperCase(),
    studioId: normalized.studioId,
    paymentId: normalized.paymentId,
    requestMetadata: {
      usage: normalized.usage,
      initialProviderPaymentId: normalized.initialProviderPaymentId,
    },
  }
}
