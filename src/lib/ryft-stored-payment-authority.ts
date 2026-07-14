import type { PaymentMethodReference, StoredPaymentConsent } from "@prisma/client"

export type ProviderStoredCredentialUsage = "RECURRING" | "UNSCHEDULED"

export type RyftStoredPaymentAuthority = {
  method: Pick<
    PaymentMethodReference,
    | "provider"
    | "accountScopeId"
    | "providerPaymentMethodId"
    | "providerCustomerId"
    | "clientId"
    | "studioId"
    | "status"
    | "reusable"
  >
  consent: Pick<
    StoredPaymentConsent,
    | "provider"
    | "accountScopeId"
    | "providerPaymentMethodId"
    | "initialProviderPaymentId"
    | "clientId"
    | "studioId"
    | "usage"
    | "status"
    | "expiresAt"
    | "revokedAt"
  >
}

export class StoredPaymentAuthorityError extends Error {
  readonly code = "STORED_PAYMENT_AUTHORITY_INVALID"

  constructor(message: string) {
    super(message)
    this.name = "StoredPaymentAuthorityError"
  }
}

export function requiredStoredPaymentText(value: unknown, field: string) {
  const normalized = typeof value === "string" ? value.trim() : ""
  if (!normalized) throw new StoredPaymentAuthorityError(`${field} is required`)
  return normalized
}

export function assertRyftStoredPaymentAuthority(input: {
  authority: RyftStoredPaymentAuthority
  studioId: string
  clientId: string
  accountScopeId: string
  providerCustomerId: string
  providerPaymentMethodId: string
  initialProviderPaymentId: string
  usage: ProviderStoredCredentialUsage
  now?: Date
}) {
  const { method, consent } = input.authority
  const now = input.now || new Date()
  const expected = {
    studioId: requiredStoredPaymentText(input.studioId, "studioId"),
    clientId: requiredStoredPaymentText(input.clientId, "clientId"),
    accountScopeId: requiredStoredPaymentText(input.accountScopeId, "Ryft accountScopeId"),
    providerCustomerId: requiredStoredPaymentText(
      input.providerCustomerId,
      "Ryft customer id"
    ),
    providerPaymentMethodId: requiredStoredPaymentText(
      input.providerPaymentMethodId,
      "Ryft payment method id"
    ),
    initialProviderPaymentId: requiredStoredPaymentText(
      input.initialProviderPaymentId,
      "initial Ryft Payment Session id"
    ),
  }
  if (
    method.provider !== "RYFT" ||
    method.studioId !== expected.studioId ||
    method.clientId !== expected.clientId ||
    method.accountScopeId !== expected.accountScopeId ||
    method.providerCustomerId !== expected.providerCustomerId ||
    method.providerPaymentMethodId !== expected.providerPaymentMethodId ||
    method.status !== "ACTIVE" ||
    !method.reusable
  ) {
    throw new StoredPaymentAuthorityError(
      "Ryft payment method is not active, reusable, or scoped to this customer"
    )
  }
  if (
    consent.provider !== "RYFT" ||
    consent.studioId !== expected.studioId ||
    consent.clientId !== expected.clientId ||
    consent.accountScopeId !== expected.accountScopeId ||
    consent.providerPaymentMethodId !== expected.providerPaymentMethodId ||
    consent.initialProviderPaymentId !== expected.initialProviderPaymentId ||
    consent.usage !== input.usage ||
    consent.status !== "ACTIVE" ||
    consent.revokedAt ||
    (consent.expiresAt && consent.expiresAt <= now)
  ) {
    throw new StoredPaymentAuthorityError(
      "Active Ryft stored-payment consent with the required initial-payment lineage was not found"
    )
  }
  return expected
}
