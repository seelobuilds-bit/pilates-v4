import type { PaymentProviderName } from "./provider-types"
import { isProviderPaymentMethodRecoveryPurpose } from "./provider-payment-method-recovery-proof"

export class StoredPaymentAuthorityError extends Error {
  readonly code = "STORED_PAYMENT_AUTHORITY_ERROR"

  constructor(message: string) {
    super(message)
    this.name = "StoredPaymentAuthorityError"
  }
}

export type StoredPaymentAuthority = {
  provider: PaymentProviderName
  providerAccountId: string
  providerAccountScopeId?: string | null
  studioId?: string | null
  clientId: string
  providerCustomerRefId: string
  externalProviderCustomerId?: string | null
  providerPaymentMethodRefId: string
  externalProviderPaymentMethodId?: string | null
  mandateId: string
  mandateStatus: string
  mandateUsage: "RECURRING" | "UNSCHEDULED"
  consentVersion: number
  termsTextHash: string
  consentedAt: Date | null
  expiresAt: Date | null
  initialPaymentId: string | null
  initialPaymentStatus: string | null
  initialProviderTransactionId: string | null
  setupPaymentOperationId?: string | null
  setupOperation?: {
    id: string
    type: string
    status: string
    studioId: string
    providerAccountId: string
    providerResourceId: string | null
    credentialProviderAccountId: string | null
    requestMetadata: unknown
    responseMetadata: unknown
  } | null
  paymentMethodStatus: string
  paymentMethodReusable: boolean
}

function required(value: string | null | undefined, field: string) {
  if (!value?.trim()) throw new StoredPaymentAuthorityError(`${field} is missing`)
  return value.trim()
}

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function assertStoredPaymentAuthority(input: {
  authority: StoredPaymentAuthority
  expectedProvider: PaymentProviderName
  expectedProviderAccountId: string
  expectedClientId: string
  requiredUsage: "RECURRING" | "UNSCHEDULED"
  now?: Date
}) {
  const authority = input.authority
  if (
    authority.provider !== input.expectedProvider ||
    required(authority.providerAccountId, "Provider account") !== input.expectedProviderAccountId ||
    required(authority.clientId, "Client") !== input.expectedClientId
  ) {
    throw new StoredPaymentAuthorityError("Stored payment authority belongs to another provider scope")
  }
  if (authority.mandateStatus !== "ACTIVE" || authority.paymentMethodStatus !== "ACTIVE") {
    throw new StoredPaymentAuthorityError("Stored payment authority is not active")
  }
  if (!authority.paymentMethodReusable) {
    throw new StoredPaymentAuthorityError("Payment method is not reusable")
  }
  if (authority.mandateUsage !== input.requiredUsage) {
    throw new StoredPaymentAuthorityError("Stored payment authority does not cover this usage")
  }
  if (!Number.isSafeInteger(authority.consentVersion) || authority.consentVersion < 1) {
    throw new StoredPaymentAuthorityError("Stored payment consent version is invalid")
  }
  if (!/^[a-f0-9]{64}$/.test(authority.termsTextHash)) {
    throw new StoredPaymentAuthorityError("Stored payment consent evidence is invalid")
  }
  if (!authority.consentedAt || authority.consentedAt.getTime() > (input.now || new Date()).getTime()) {
    throw new StoredPaymentAuthorityError("Stored payment consent timestamp is invalid")
  }
  if (authority.expiresAt && authority.expiresAt.getTime() <= (input.now || new Date()).getTime()) {
    throw new StoredPaymentAuthorityError("Stored payment authority has expired")
  }
  required(authority.providerCustomerRefId, "Provider customer")
  required(authority.providerPaymentMethodRefId, "Provider payment method")
  required(authority.mandateId, "Mandate")
  const hasInitialPaymentProof = Boolean(
    authority.initialPaymentId ||
      authority.initialProviderTransactionId ||
      authority.initialPaymentStatus
  )
  const hasSetupProof = Boolean(
    authority.setupPaymentOperationId || authority.setupOperation
  )
  if (hasInitialPaymentProof === hasSetupProof) {
    throw new StoredPaymentAuthorityError(
      "Stored payment authority must have exactly one verified origin"
    )
  }
  if (hasInitialPaymentProof) {
    required(authority.initialPaymentId, "Initial customer-initiated payment")
    required(authority.initialProviderTransactionId, "Initial provider transaction")
    if (authority.initialPaymentStatus !== "SUCCEEDED") {
      throw new StoredPaymentAuthorityError("Initial customer-initiated payment is not verified")
    }
    return authority
  }

  const operation = authority.setupOperation
  const requestMetadata = record(operation?.requestMetadata)
  const responseMetadata = record(operation?.responseMetadata)
  const operationId = required(
    authority.setupPaymentOperationId,
    "Setup payment operation"
  )
  const studioId = required(authority.studioId, "Studio")
  const accountScopeId = required(
    authority.providerAccountScopeId,
    "Provider account scope"
  )
  const externalCustomerId = required(
    authority.externalProviderCustomerId,
    "External provider customer"
  )
  const externalPaymentMethodId = required(
    authority.externalProviderPaymentMethodId,
    "External provider payment method"
  )
  if (
    !operation ||
    operation.id !== operationId ||
    operation.type !== "SETUP_PAYMENT_METHOD" ||
    operation.status !== "SUCCEEDED" ||
    operation.studioId !== studioId ||
    operation.providerAccountId !== input.expectedProviderAccountId ||
    operation.credentialProviderAccountId !== input.expectedProviderAccountId ||
    !operation.providerResourceId ||
    !isProviderPaymentMethodRecoveryPurpose(requestMetadata?.purpose) ||
    requestMetadata.studioId !== studioId ||
    requestMetadata.clientId !== input.expectedClientId ||
    requestMetadata.providerAccountId !== input.expectedProviderAccountId ||
    requestMetadata.externalCustomerId !== externalCustomerId ||
    requestMetadata.usage !== input.requiredUsage ||
    requestMetadata.consentVersion !== authority.consentVersion ||
    requestMetadata.consentTextHash !== authority.termsTextHash ||
    responseMetadata?.canonicalReadVerified !== true ||
    responseMetadata.provider !== input.expectedProvider ||
    responseMetadata.accountScopeId !== accountScopeId ||
    responseMetadata.providerSetupId !== operation.providerResourceId ||
    responseMetadata.providerCustomerId !== externalCustomerId ||
    responseMetadata.providerPaymentMethodId !== externalPaymentMethodId ||
    responseMetadata.usage !== input.requiredUsage ||
    responseMetadata.methodStatus !== "ACTIVE" ||
    responseMetadata.methodReusable !== true ||
    responseMetadata.consentVersion !== authority.consentVersion ||
    responseMetadata.consentTextHash !== authority.termsTextHash
  ) {
    throw new StoredPaymentAuthorityError(
      "Provider payment-method setup is not exact canonical authority"
    )
  }
  return authority
}

export function assertSavedMethodBelongsToCustomer(input: {
  methodAccountId: string
  customerAccountId: string
  methodClientId: string
  customerClientId: string
  methodExternalCustomerId: string
  customerExternalId: string
}) {
  if (
    input.methodAccountId !== input.customerAccountId ||
    input.methodClientId !== input.customerClientId ||
    input.methodExternalCustomerId !== input.customerExternalId
  ) {
    throw new StoredPaymentAuthorityError("Saved payment method and customer scope do not match")
  }
}

export function savedPaymentMethodPortability(input: {
  fromProvider: PaymentProviderName
  fromAccountId: string
  toProvider: PaymentProviderName
  toAccountId: string
  providerApprovedVaultMigration: boolean
}) {
  const sameScope =
    input.fromProvider === input.toProvider && input.fromAccountId === input.toAccountId
  return {
    reusableWithoutNewConsent: sameScope,
    migrationMayBeCoordinated:
      !sameScope && input.providerApprovedVaultMigration,
    customerMustReenterPaymentMethod:
      !sameScope && !input.providerApprovedVaultMigration,
  }
}

export function lostProviderAccountRenewalAction(input: {
  accountStatus: string
  credentialStatus: string
  agreementStatus: string
}) {
  if (
    input.accountStatus === "ACTIVE" &&
    input.credentialStatus === "ACTIVE" &&
    input.agreementStatus === "ACTIVE"
  ) {
    return "CONTINUE" as const
  }
  return "PAUSE_AND_COLLECT_NEW_MANDATE" as const
}
