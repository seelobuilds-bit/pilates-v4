import {
  Prisma,
  type PaymentOrigin,
  type PaymentProviderEnvironment,
} from "@prisma/client"
import {
  canClaimPaymentOperation,
  type JsonValue,
} from "./payment-operations"
import { resolveSingleProviderBillingAuthority } from "./provider-billing-authority"
import { providerPaymentMethodAuthorityLockKey } from "./provider-payment-method-authority-lock"
import { providerAccountRetirementBlocksExecution } from "./provider-account-retirement"
import { assertStoredPaymentAuthority } from "./stored-payment-authority"
import {
  normalizePaymentCurrency,
  type PaymentProviderName,
} from "./provider-types"

type AgreementParent =
  | Readonly<{ kind: "CLIENT_BOOKING_PLAN"; id: string }>
  | Readonly<{ kind: "VAULT_SUBSCRIBER"; id: string }>
  | Readonly<{ kind: "VAULT_BUNDLE_SUBSCRIPTION"; id: string }>

export type ProviderChargeAuthorityBoundaryInput = Readonly<{
  operationId: string
  operationKey: string
  requestFingerprint: string
  idempotencyKey: string | null
  paymentId: string
  studioId: string
  clientId: string
  provider: PaymentProviderName
  providerEnvironment: PaymentProviderEnvironment
  providerAccountId: string
  providerAccountScopeId: string
  credentialVersionId: string
  paymentRouteId: string
  locationId: string | null
  amountMinor: number
  currency: string
  description: string
  origin: PaymentOrigin
  providerCustomerId: string
  externalCustomerId: string
  providerPaymentMethodId: string
  externalPaymentMethodId: string
  storedPaymentMandateId: string
  externalMandateId: string | null
  consentVersion: number
  consentTermsTextHash: string
  consentedAt: Date | null
  mandateExpiresAt: Date | null
  usage: "RECURRING" | "UNSCHEDULED"
  initialPaymentId: string | null
  initialProviderTransactionId: string | null
  setupPaymentOperationId: string | null
  setupCredentialVersionId: string | null
  providerBillingAgreementId: string | null
  agreementVersion: number | null
  agreementParent: AgreementParent | null
  requestPurpose:
    | "CURRENT_SCHEDULED_RENEWAL"
    | "STORE_ORDER"
    | "MANUAL_CUSTOMER_ACTION"
}>

export type ProviderChargeAuthorityBoundary = Readonly<{
  provider: PaymentProviderName
  providerAccountId: string
  providerAccountScopeId: string
  credentialVersionId: string
  idempotencyKey: string
  externalCustomerId: string
  externalPaymentMethodId: string
  externalMandateId: string | null
  initialProviderTransactionId: string | null
}>

export type ProviderChargeAuthorityBoundaryDecision =
  | Readonly<{
      claim: true
      boundary: ProviderChargeAuthorityBoundary
    }>
  | Readonly<{
      claim: false
      errorCode: "SAVED_METHOD_AUTHORITY_CHANGED_BEFORE_WRITE"
      errorMessage: string
    }>

function rejected(message: string): ProviderChargeAuthorityBoundaryDecision {
  return {
    claim: false,
    errorCode: "SAVED_METHOD_AUTHORITY_CHANGED_BEFORE_WRITE",
    errorMessage: message,
  }
}

function jsonRecord(value: JsonValue | Prisma.JsonValue | null | undefined) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

async function lockAuthorityRows(
  tx: Prisma.TransactionClient,
  input: ProviderChargeAuthorityBoundaryInput
) {
  // PaymentOperation is already locked by claimProviderPaymentOperation. It is
  // deliberately included again here so this boundary remains safe if the
  // claim implementation is refactored later.
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${input.providerAccountId} FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "PaymentProviderCredentialVersion" WHERE id = ${input.credentialVersionId} FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ProviderCustomer" WHERE id = ${input.providerCustomerId} FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ProviderPaymentMethod" WHERE id = ${input.providerPaymentMethodId} FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "StoredPaymentMandate" WHERE id = ${input.storedPaymentMandateId} FOR UPDATE`
  )
  if (input.initialPaymentId) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.initialPaymentId} FOR UPDATE`
    )
  }
  if (input.setupPaymentOperationId) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.setupPaymentOperationId} FOR UPDATE`
    )
  }
  if (input.setupCredentialVersionId) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentProviderCredentialVersion" WHERE id = ${input.setupCredentialVersionId} FOR UPDATE`
    )
  }
  if (input.providerBillingAgreementId && !input.agreementParent) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE id = ${input.providerBillingAgreementId} FOR UPDATE`
    )
  }
  if (input.agreementParent?.kind === "CLIENT_BOOKING_PLAN") {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.agreementParent.id} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId" = ${input.agreementParent.id} FOR UPDATE`
    )
  }
  if (input.agreementParent?.kind === "VAULT_SUBSCRIBER") {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${input.agreementParent.id} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "vaultSubscriberId" = ${input.agreementParent.id} FOR UPDATE`
    )
  }
  if (input.agreementParent?.kind === "VAULT_BUNDLE_SUBSCRIPTION") {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "VaultBundleSubscription" WHERE id = ${input.agreementParent.id} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "vaultBundleSubscriptionId" = ${input.agreementParent.id} FOR UPDATE`
    )
  }
}

function parentWhere(parent: AgreementParent): Prisma.ProviderBillingAgreementWhereInput {
  switch (parent.kind) {
    case "CLIENT_BOOKING_PLAN":
      return { clientBookingPlanId: parent.id }
    case "VAULT_SUBSCRIBER":
      return { vaultSubscriberId: parent.id }
    case "VAULT_BUNDLE_SUBSCRIPTION":
      return { vaultBundleSubscriptionId: parent.id }
  }
}

/**
 * Linearization boundary for every provider saved-method write.
 *
 * The invalidating payment-method webhook takes the same advisory lock. If the
 * webhook wins, this guard observes revoked authority and closes the reserved
 * operation. If this guard wins, IN_PROGRESS is committed against one exact,
 * fully re-read authority snapshot before the provider write is allowed.
 */
export async function lockAndValidateProviderChargeAuthority(
  tx: Prisma.TransactionClient,
  input: ProviderChargeAuthorityBoundaryInput,
  requestedNow?: Date
): Promise<ProviderChargeAuthorityBoundaryDecision> {
  const authorityLockKey = providerPaymentMethodAuthorityLockKey({
    providerAccountId: input.providerAccountId,
    externalPaymentMethodId: input.externalPaymentMethodId,
  })
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${authorityLockKey}, 0))::text AS "lockAcquired"`
  )
  await lockAuthorityRows(tx, input)
  // Observe the default clock only after every authority row is locked. A
  // concurrent switch or revocation must not make this transaction compare a
  // newly committed authority boundary against a timestamp captured while it
  // was still waiting for the lock.
  const now = requestedNow || new Date()

  const operation = await tx.paymentOperation.findUnique({
    where: { id: input.operationId },
    include: {
      payment: true,
      providerAccount: {
        include: {
          capabilities: { select: { capability: true, status: true } },
        },
      },
      credentialVersion: true,
    },
  })
  if (!operation || !operation.payment || !operation.credentialVersion) {
    return rejected("The saved-method operation, payment, or credential disappeared")
  }
  const payment = operation.payment
  const account = operation.providerAccount
  const credential = operation.credentialVersion
  if (
    operation.id !== input.operationId ||
    operation.operationKey !== input.operationKey ||
    operation.requestFingerprint !== input.requestFingerprint ||
    !operation.idempotencyKey ||
    !input.idempotencyKey ||
    operation.idempotencyKey !== input.idempotencyKey ||
    operation.type !== "CHARGE_SAVED_METHOD" ||
    !canClaimPaymentOperation(operation, now) ||
    operation.studioId !== input.studioId ||
    operation.paymentId !== input.paymentId ||
    operation.providerAccountId !== input.providerAccountId ||
    operation.credentialVersionId !== input.credentialVersionId ||
    operation.providerBillingAgreementId !== input.providerBillingAgreementId ||
    operation.amountMinor !== input.amountMinor ||
    normalizePaymentCurrency(operation.currency || "") !== input.currency
  ) {
    return rejected("The saved-method operation identity changed before the provider write")
  }
  const requestMetadata = jsonRecord(operation.requestMetadata)
  if (
    requestMetadata?.purpose !== input.requestPurpose ||
    (input.usage === "RECURRING" &&
      requestMetadata.providerBillingAgreementId !==
        input.providerBillingAgreementId) ||
    (input.usage === "UNSCHEDULED" &&
      requestMetadata.storedPaymentMandateId !== input.storedPaymentMandateId)
  ) {
    return rejected("The saved-method operation purpose or authority reference changed")
  }
  if (
    payment.id !== input.paymentId ||
    payment.studioId !== input.studioId ||
    payment.clientId !== input.clientId ||
    payment.provider !== input.provider ||
    payment.providerAccountId !== input.providerAccountId ||
    payment.paymentRouteId !== input.paymentRouteId ||
    payment.locationId !== input.locationId ||
    payment.providerCustomerRefId !== input.providerCustomerId ||
    payment.providerPaymentMethodRefId !== input.providerPaymentMethodId ||
    payment.amountMinor !== input.amountMinor ||
    payment.amount !== input.amountMinor ||
    normalizePaymentCurrency(payment.currency) !== input.currency ||
    payment.description !== input.description ||
    payment.origin !== input.origin ||
    payment.collectionMethod !== "CARD_ON_FILE" ||
    !["PENDING", "PROCESSING"].includes(payment.status)
  ) {
    return rejected("The reserved saved-method payment identity changed")
  }
  if (
    account.id !== input.providerAccountId ||
    account.studioId !== input.studioId ||
    account.provider !== input.provider ||
    account.environment !== input.providerEnvironment ||
    account.externalMerchantAccountId !== input.providerAccountScopeId ||
    account.ownership !== "STUDIO_OWNED" ||
    account.connectionType === "LEGACY_CONNECT" ||
    account.status !== "ACTIVE" ||
    !account.acceptsNewPayments ||
    account.disabledAt !== null ||
    providerAccountRetirementBlocksExecution(account.metadata) ||
    ![
      "PAYMENTS",
      "CUSTOMERS",
      "SAVED_PAYMENT_METHODS",
      "OFF_SESSION_PAYMENTS",
      "WEBHOOKS",
    ].every(
      (required) =>
        account.capabilities.some(
          (capability) =>
            capability.capability === required &&
            capability.status === "AVAILABLE"
        )
    )
  ) {
    return rejected("The pinned studio-owned provider account is no longer active")
  }
  if (
    credential.id !== input.credentialVersionId ||
    credential.providerAccountId !== account.id ||
    !["ACTIVE", "ROTATING", "HISTORICAL"].includes(credential.status) ||
    credential.validFrom.getTime() > now.getTime() ||
    (credential.expiresAt && credential.expiresAt.getTime() <= now.getTime()) ||
    credential.revokedAt
  ) {
    return rejected("The pinned provider credential is inactive, expired, or revoked")
  }

  const customer = await tx.providerCustomer.findUnique({
    where: { id: input.providerCustomerId },
  })
  const method = await tx.providerPaymentMethod.findUnique({
    where: { id: input.providerPaymentMethodId },
  })
  const mandate = await tx.storedPaymentMandate.findUnique({
    where: { id: input.storedPaymentMandateId },
    include: {
      initialPayment: {
        include: {
          refunds: {
            where: { status: { notIn: ["FAILED", "CANCELED"] } },
            take: 1,
            select: { id: true },
          },
        },
      },
      setupPaymentOperation: {
        select: {
          id: true,
          type: true,
          status: true,
          studioId: true,
          providerAccountId: true,
          providerResourceId: true,
          requestMetadata: true,
          responseMetadata: true,
          credentialVersionId: true,
          credentialVersion: { select: { providerAccountId: true } },
        },
      },
    },
  })
  if (!customer || !method || !mandate) {
    return rejected("The saved customer, method, or mandate disappeared")
  }
  if (
    customer.id !== input.providerCustomerId ||
    customer.providerAccountId !== account.id ||
    customer.studioId !== input.studioId ||
    customer.clientId !== input.clientId ||
    customer.externalCustomerId !== input.externalCustomerId ||
    customer.status !== "ACTIVE"
  ) {
    return rejected("The saved provider customer is inactive or belongs to another scope")
  }
  if (
    method.id !== input.providerPaymentMethodId ||
    method.providerAccountId !== account.id ||
    method.providerCustomerId !== customer.id ||
    method.studioId !== input.studioId ||
    method.clientId !== input.clientId ||
    method.externalPaymentMethodId !== input.externalPaymentMethodId ||
    method.status !== "ACTIVE" ||
    !method.reusable ||
    method.revokedAt !== null ||
    method.deletedAt !== null ||
    (method.expiryYear !== null &&
      method.expiryMonth !== null &&
      new Date(Date.UTC(method.expiryYear, method.expiryMonth, 1)).getTime() <=
        now.getTime())
  ) {
    return rejected("The saved payment method is inactive, revoked, or non-reusable")
  }
  if (
    mandate.id !== input.storedPaymentMandateId ||
    mandate.providerAccountId !== account.id ||
    mandate.providerCustomerId !== customer.id ||
    mandate.providerPaymentMethodId !== method.id ||
    mandate.studioId !== input.studioId ||
    mandate.clientId !== input.clientId ||
    mandate.usage !== input.usage ||
    mandate.status !== "ACTIVE" ||
    mandate.revokedAt !== null ||
    mandate.supersededById !== null ||
    (mandate.externalMandateId || null) !== input.externalMandateId ||
    mandate.consentVersion !== input.consentVersion ||
    mandate.termsTextHash !== input.consentTermsTextHash ||
    !mandate.consentedAt ||
    !input.consentedAt ||
    mandate.consentedAt.getTime() !== input.consentedAt.getTime() ||
    mandate.expiresAt?.getTime() !== input.mandateExpiresAt?.getTime() ||
    mandate.initialPaymentId !== input.initialPaymentId ||
    mandate.initialProviderTransactionId !==
      input.initialProviderTransactionId ||
    mandate.setupPaymentOperationId !== input.setupPaymentOperationId ||
    Boolean(mandate.initialPaymentId) ===
      Boolean(mandate.setupPaymentOperationId) ||
    (mandate.expiresAt && mandate.expiresAt.getTime() <= now.getTime())
  ) {
    return rejected("The saved payment mandate is inactive, revoked, expired, or superseded")
  }
  if (
    mandate.initialPaymentId &&
    (!mandate.initialPayment ||
      mandate.initialPayment.id !== input.initialPaymentId ||
      mandate.initialPayment.studioId !== input.studioId ||
      mandate.initialPayment.clientId !== input.clientId ||
      mandate.initialPayment.providerAccountId !== account.id ||
      mandate.initialPayment.providerCustomerRefId !== customer.id ||
      mandate.initialPayment.providerPaymentMethodRefId !== method.id ||
      mandate.initialPayment.status !== "SUCCEEDED" ||
      mandate.initialPayment.providerTransactionId !==
        input.initialProviderTransactionId ||
      mandate.initialPayment.refunds.length > 0)
  ) {
    return rejected("The original customer payment no longer proves reusable authority")
  }
  if (
    mandate.setupPaymentOperationId &&
    (!mandate.setupPaymentOperation ||
      mandate.setupPaymentOperation.id !== input.setupPaymentOperationId ||
      mandate.setupPaymentOperation.credentialVersionId !==
        input.setupCredentialVersionId)
  ) {
    return rejected("The provider setup proof identity changed")
  }
  try {
    assertStoredPaymentAuthority({
      authority: {
        provider: account.provider,
        providerAccountId: account.id,
        providerAccountScopeId: account.externalMerchantAccountId,
        studioId: mandate.studioId,
        clientId: mandate.clientId,
        providerCustomerRefId: customer.id,
        externalProviderCustomerId: customer.externalCustomerId,
        providerPaymentMethodRefId: method.id,
        externalProviderPaymentMethodId: method.externalPaymentMethodId,
        mandateId: mandate.id,
        mandateStatus: mandate.status,
        mandateUsage: mandate.usage,
        consentVersion: mandate.consentVersion,
        termsTextHash: mandate.termsTextHash,
        consentedAt: mandate.consentedAt,
        expiresAt: mandate.expiresAt,
        initialPaymentId: mandate.initialPaymentId,
        initialPaymentStatus: mandate.initialPayment?.status || null,
        initialProviderTransactionId: mandate.initialProviderTransactionId,
        setupPaymentOperationId: mandate.setupPaymentOperationId,
        setupOperation: mandate.setupPaymentOperation
          ? {
              id: mandate.setupPaymentOperation.id,
              type: mandate.setupPaymentOperation.type,
              status: mandate.setupPaymentOperation.status,
              studioId: mandate.setupPaymentOperation.studioId,
              providerAccountId:
                mandate.setupPaymentOperation.providerAccountId,
              providerResourceId:
                mandate.setupPaymentOperation.providerResourceId,
              credentialProviderAccountId:
                mandate.setupPaymentOperation.credentialVersion
                  ?.providerAccountId || null,
              requestMetadata:
                mandate.setupPaymentOperation.requestMetadata,
              responseMetadata:
                mandate.setupPaymentOperation.responseMetadata,
            }
          : null,
        paymentMethodStatus: method.status,
        paymentMethodReusable: method.reusable,
      },
      expectedProvider: input.provider,
      expectedProviderAccountId: input.providerAccountId,
      expectedClientId: input.clientId,
      requiredUsage: input.usage,
      now,
    })
  } catch (error) {
    return rejected(
      error instanceof Error
        ? error.message
        : "Stored payment authority could not be verified"
    )
  }

  if (input.usage === "RECURRING") {
    if (
      !input.providerBillingAgreementId ||
      !input.agreementParent ||
      input.agreementVersion === null
    ) {
      return rejected("The recurring agreement identity is incomplete")
    }
    const agreements = await tx.providerBillingAgreement.findMany({
      where: parentWhere(input.agreementParent),
      include: {
        clientBookingPlan: true,
        vaultSubscriber: { include: { plan: { select: { studioId: true } } } },
        vaultBundleSubscription: {
          include: { bundle: { select: { studioId: true } } },
        },
      },
      orderBy: { version: "desc" },
    })
    const authority = resolveSingleProviderBillingAuthority(agreements)
    if (
      authority.kind !== "EXACT" ||
      authority.authority.id !== input.providerBillingAgreementId
    ) {
      return rejected("The recurring parent no longer has one exact billing authority")
    }
    const agreement = authority.authority
    const agreementMismatch =
      agreement.version !== input.agreementVersion
        ? "The recurring agreement version changed"
        : agreement.billingMode !== "CURRENT_SCHEDULED"
          ? "The recurring agreement billing mode changed"
          : agreement.externalSubscriptionId !== null
            ? "The recurring agreement is owned by an external subscription"
            : agreement.status !== "ACTIVE"
              ? "The recurring agreement is no longer active"
              : agreement.cancelAtPeriodEnd || agreement.canceledAt !== null
                ? "The recurring agreement was canceled"
                : agreement.effectiveFrom === null
                  ? "The recurring agreement has not become effective"
                  : agreement.effectiveFrom.getTime() > now.getTime()
                    ? "The recurring agreement effective time is in the future"
                    : agreement.effectiveUntil &&
                        agreement.effectiveUntil.getTime() <= now.getTime()
                      ? "The recurring agreement has expired"
                      : agreement.studioId !== input.studioId
                        ? "The recurring agreement studio changed"
                        : agreement.providerAccountId !== account.id
                          ? "The recurring agreement provider account changed"
                          : agreement.providerCustomerId !== customer.id
                            ? "The recurring agreement customer changed"
                            : agreement.providerPaymentMethodId !== method.id
                              ? "The recurring agreement payment method changed"
                              : agreement.storedPaymentMandateId !== mandate.id
                                ? "The recurring agreement mandate changed"
                                : null
    if (agreementMismatch) return rejected(agreementMismatch)
    const parentCount =
      Number(Boolean(agreement.clientBookingPlanId)) +
      Number(Boolean(agreement.vaultSubscriberId)) +
      Number(Boolean(agreement.vaultBundleSubscriptionId))
    if (parentCount !== 1) {
      return rejected("The recurring agreement parent identity is ambiguous")
    }
    if (input.agreementParent.kind === "CLIENT_BOOKING_PLAN") {
      const plan = agreement.clientBookingPlan
      if (
        agreement.clientBookingPlanId !== input.agreementParent.id ||
        !plan ||
        plan.id !== input.agreementParent.id ||
        plan.studioId !== input.studioId ||
        plan.clientId !== input.clientId ||
        plan.locationId !== input.locationId ||
        !["MEMBERSHIP", "PACK"].includes(plan.kind) ||
        !["active", "pending_payment", "billing"].includes(plan.status) ||
        !plan.autoRenew ||
        plan.cancelledAt !== null ||
        plan.stripeProcessor !== "PROVIDER_NEUTRAL" ||
        plan.stripeSubscriptionId !== null
      ) {
        return rejected("The membership or pack was canceled, inactive, or changed")
      }
    } else if (input.agreementParent.kind === "VAULT_SUBSCRIBER") {
      const subscriber = agreement.vaultSubscriber
      if (
        agreement.vaultSubscriberId !== input.agreementParent.id ||
        !subscriber ||
        subscriber.id !== input.agreementParent.id ||
        subscriber.plan.studioId !== input.studioId ||
        subscriber.clientId !== input.clientId ||
        subscriber.teacherId !== null ||
        subscriber.userId !== null ||
        !["active", "past_due"].includes(subscriber.status) ||
        subscriber.cancelledAt !== null ||
        subscriber.stripeProcessor !== "PROVIDER_NEUTRAL" ||
        subscriber.stripeConnectedAccountId !== account.id
      ) {
        return rejected("The Vault subscription was canceled, inactive, or changed")
      }
    } else {
      const subscriber = agreement.vaultBundleSubscription
      if (
        agreement.vaultBundleSubscriptionId !== input.agreementParent.id ||
        !subscriber ||
        subscriber.id !== input.agreementParent.id ||
        subscriber.bundle.studioId !== input.studioId ||
        subscriber.clientId !== input.clientId ||
        subscriber.teacherId !== null ||
        subscriber.userId !== null ||
        !["active", "past_due"].includes(subscriber.status) ||
        subscriber.cancelledAt !== null ||
        subscriber.stripeSubscriptionId !== null
      ) {
        return rejected("The Vault bundle subscription was canceled, inactive, or changed")
      }
    }
  } else if (
    input.providerBillingAgreementId !== null ||
    input.agreementVersion !== null ||
    input.agreementParent !== null
  ) {
    return rejected("An unscheduled saved-method charge cannot use recurring authority")
  }

  return {
    claim: true,
    boundary: {
      provider: account.provider,
      providerAccountId: account.id,
      providerAccountScopeId: account.externalMerchantAccountId,
      credentialVersionId: credential.id,
      idempotencyKey: operation.idempotencyKey as string,
      externalCustomerId: customer.externalCustomerId,
      externalPaymentMethodId: method.externalPaymentMethodId,
      externalMandateId: mandate.externalMandateId,
      initialProviderTransactionId: mandate.initialProviderTransactionId,
    },
  }
}
