import { Prisma, type PaymentOrigin } from "@prisma/client"
import { db } from "@/lib/db"
import {
  claimProviderPaymentOperation,
  recordProviderPaymentOperationOutcome,
  reserveProviderPaymentOperation,
  type ProviderPaymentReservationData,
  type ProviderPaymentOperationClaimGuard,
} from "./payment-operation-service"
import {
  lockAndValidateProviderChargeAuthority,
  type ProviderChargeAuthorityBoundary,
} from "./provider-charge-authority-boundary"
import type { JsonValue } from "./payment-operations"
import { resolvePaymentRouteFromDatabase } from "./payment-routing-service"
import {
  assertSavedMethodChargeResult,
  providerRenewalStatus,
} from "./provider-recurring-billing-safety"
import {
  getPaymentProviderExecutionResolver,
  paymentProviderRuntimeEnvironment,
} from "./provider-platform-runtime"
import { isDefinitiveProviderPaymentFailure } from "./provider-errors"
import { assertStoredPaymentAuthority } from "./stored-payment-authority"
import {
  assertMinorAmount,
  normalizePaymentCurrency,
  type ProviderPaymentResult,
} from "./provider-types"

export class ProviderRecurringChargeError extends Error {
  constructor(
    readonly code:
      | "RECURRING_AGREEMENT_UNAVAILABLE"
      | "RECURRING_AUTHORITY_UNAVAILABLE"
      | "RECURRING_ROUTE_CHANGED"
      | "RECURRING_PROVIDER_UNSUPPORTED"
      | "RECURRING_CHARGE_OUTCOME_UNKNOWN",
    message: string,
    readonly paymentOperationId?: string
  ) {
    super(message)
    this.name = "ProviderRecurringChargeError"
  }
}

export type CurrentScheduledAgreementChargeInput = Readonly<{
  agreementId: string
  operationKey: string
  amountMinor: number
  currency: string
  description: string
  origin: PaymentOrigin
  locationId: string | null
  requestFingerprintPayload: JsonValue
  metadata: Readonly<Record<string, string>>
  localMetadata?: Prisma.InputJsonValue
  paymentData?: Omit<ProviderPaymentReservationData, "storedPaymentAuthority">
  beforeOperationClaim?: ProviderPaymentOperationClaimGuard
}>

function returnUrl() {
  const configured = process.env.PAYMENT_CHECKOUT_BASE_URL?.trim()
  if (!configured) return "https://thecurrent.app/payments/renewal"
  const url = new URL("/payments/renewal", configured)
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ProviderRecurringChargeError(
      "RECURRING_PROVIDER_UNSUPPORTED",
      "Recurring payment return URL is not configured securely"
    )
  }
  return url.toString()
}

async function loadExactAgreement(input: {
  agreementId: string
  locationId: string | null
  amountMinor: number
  currency: string
  now: Date
}) {
  const agreement = await db.providerBillingAgreement.findFirst({
    where: {
      id: input.agreementId,
      status: "ACTIVE",
      billingMode: "CURRENT_SCHEDULED",
      cancelAtPeriodEnd: false,
      providerPaymentMethodId: { not: null },
      storedPaymentMandateId: { not: null },
    },
    include: {
      providerAccount: {
        include: {
          capabilities: { select: { capability: true, status: true } },
        },
      },
      providerCustomer: true,
      providerPaymentMethod: true,
      storedPaymentMandate: {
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
              credentialVersion: {
                select: { providerAccountId: true },
              },
            },
          },
        },
      },
      clientBookingPlan: {
        select: {
          id: true,
          studioId: true,
          clientId: true,
          locationId: true,
          status: true,
          autoRenew: true,
        },
      },
      vaultSubscriber: {
        select: {
          id: true,
          clientId: true,
          teacherId: true,
          userId: true,
          status: true,
          plan: { select: { studioId: true } },
        },
      },
      vaultBundleSubscription: {
        select: {
          id: true,
          clientId: true,
          teacherId: true,
          userId: true,
          status: true,
          bundle: { select: { studioId: true } },
        },
      },
    },
  })
  if (!agreement) {
    throw new ProviderRecurringChargeError(
      "RECURRING_AGREEMENT_UNAVAILABLE",
      "An active Current-scheduled billing agreement was not found"
    )
  }
  const parentCount =
    Number(Boolean(agreement.clientBookingPlanId)) +
    Number(Boolean(agreement.vaultSubscriberId)) +
    Number(Boolean(agreement.vaultBundleSubscriptionId))
  if (parentCount !== 1) {
    throw new ProviderRecurringChargeError(
      "RECURRING_AGREEMENT_UNAVAILABLE",
      "Recurring billing agreement parent identity is ambiguous"
    )
  }
  const parentIdentity = agreement.clientBookingPlan
    ? {
        studioId: agreement.clientBookingPlan.studioId,
        clientId: agreement.clientBookingPlan.clientId,
        locationId: agreement.clientBookingPlan.locationId,
        eligible:
          agreement.clientBookingPlan.autoRenew &&
          ["active", "pending_payment", "billing"].includes(
            agreement.clientBookingPlan.status
          ),
      }
    : agreement.vaultSubscriber
      ? {
          studioId: agreement.vaultSubscriber.plan.studioId,
          clientId: agreement.vaultSubscriber.clientId,
          locationId: null,
          teacherId: agreement.vaultSubscriber.teacherId,
          userId: agreement.vaultSubscriber.userId,
          eligible: ["active", "past_due"].includes(
            agreement.vaultSubscriber.status
          ),
        }
      : agreement.vaultBundleSubscription
        ? {
            studioId: agreement.vaultBundleSubscription.bundle.studioId,
            clientId: agreement.vaultBundleSubscription.clientId,
            locationId: null,
            teacherId: agreement.vaultBundleSubscription.teacherId,
            userId: agreement.vaultBundleSubscription.userId,
            eligible: ["active", "past_due"].includes(
              agreement.vaultBundleSubscription.status
            ),
          }
        : null
  if (
    !parentIdentity ||
    parentIdentity.studioId !== agreement.studioId ||
    !parentIdentity.clientId ||
    !parentIdentity.eligible ||
    parentIdentity.locationId !== input.locationId ||
    ("teacherId" in parentIdentity && parentIdentity.teacherId !== null) ||
    ("userId" in parentIdentity && parentIdentity.userId !== null)
  ) {
    throw new ProviderRecurringChargeError(
      "RECURRING_AGREEMENT_UNAVAILABLE",
      "Recurring agreement parent does not match one exact client billing scope"
    )
  }
  const account = agreement.providerAccount
  if (
    account.ownership !== "STUDIO_OWNED" ||
    account.status !== "ACTIVE" ||
    !account.acceptsNewPayments ||
    !account.capabilities.some(
      (capability) =>
        capability.capability === "OFF_SESSION_PAYMENTS" &&
        capability.status === "AVAILABLE"
    )
  ) {
    throw new ProviderRecurringChargeError(
      "RECURRING_AGREEMENT_UNAVAILABLE",
      "The agreement's studio-owned provider account cannot accept renewals"
    )
  }
  const customer = agreement.providerCustomer
  const method = agreement.providerPaymentMethod
  const mandate = agreement.storedPaymentMandate
  const hasInitialPaymentProof = Boolean(mandate?.initialPaymentId)
  const hasSetupProof = Boolean(mandate?.setupPaymentOperationId)
  if (
    !method ||
    !mandate ||
    customer.providerAccountId !== account.id ||
    customer.studioId !== agreement.studioId ||
    customer.clientId !== parentIdentity.clientId ||
    customer.status !== "ACTIVE" ||
    method.providerAccountId !== account.id ||
    method.providerCustomerId !== customer.id ||
    method.studioId !== agreement.studioId ||
    method.clientId !== parentIdentity.clientId ||
    mandate.providerAccountId !== account.id ||
    mandate.providerCustomerId !== customer.id ||
    mandate.providerPaymentMethodId !== method.id ||
    mandate.studioId !== agreement.studioId ||
    mandate.clientId !== parentIdentity.clientId ||
    hasInitialPaymentProof === hasSetupProof ||
    (hasInitialPaymentProof &&
      (mandate.initialPayment?.providerAccountId !== account.id ||
        mandate.initialPayment?.providerTransactionId !==
          mandate.initialProviderTransactionId ||
        mandate.initialPayment.refunds.length > 0))
  ) {
    throw new ProviderRecurringChargeError(
      "RECURRING_AUTHORITY_UNAVAILABLE",
      "Recurring customer, method, mandate, or initial payment identity changed"
    )
  }
  if (
    method.expiryYear &&
    method.expiryMonth &&
    new Date(Date.UTC(method.expiryYear, method.expiryMonth, 1)) <= input.now
  ) {
    throw new ProviderRecurringChargeError(
      "RECURRING_AUTHORITY_UNAVAILABLE",
      "The recurring payment method has expired"
    )
  }
  assertStoredPaymentAuthority({
    authority: {
      provider: account.provider,
      providerAccountId: account.id,
      providerAccountScopeId: account.externalMerchantAccountId,
      studioId: agreement.studioId,
      clientId: parentIdentity.clientId,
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
            requestMetadata: mandate.setupPaymentOperation.requestMetadata,
            responseMetadata: mandate.setupPaymentOperation.responseMetadata,
          }
        : null,
      paymentMethodStatus: method.status,
      paymentMethodReusable: method.reusable,
    },
    expectedProvider: account.provider,
    expectedProviderAccountId: account.id,
    expectedClientId: parentIdentity.clientId,
    requiredUsage: "RECURRING",
    now: input.now,
  })
  if (
    normalizePaymentCurrency(input.currency) !== input.currency ||
    input.amountMinor <= 0
  ) {
    throw new ProviderRecurringChargeError(
      "RECURRING_AGREEMENT_UNAVAILABLE",
      "Recurring amount or currency is invalid"
    )
  }
  return {
    agreement,
    account,
    customer,
    method,
    mandate,
    parentIdentity,
    clientId: parentIdentity.clientId,
  }
}

async function loadResult(operationId: string) {
  const operation = await db.paymentOperation.findUnique({
    where: { id: operationId },
    include: { payment: true },
  })
  if (!operation?.payment) {
    throw new Error("Recurring payment operation was not found")
  }
  return {
    operationId: operation.id,
    paymentId: operation.payment.id,
    status: operation.status,
    errorCode: operation.lastErrorCode,
  }
}

function responseMetadata(result: ProviderPaymentResult): Prisma.InputJsonObject {
  return {
    version: 1,
    provider: result.provider,
    accountScopeId: result.accountScopeId,
    providerPaymentId: result.providerPaymentId,
    providerChargeId: result.providerChargeId || null,
    status: result.status,
    amountMinor: result.amountMinor,
    currency: result.currency,
    receiptUrl: result.receiptUrl || null,
    failureCode: result.failureCode || null,
    failureMessage: result.failureMessage || null,
    providerCreatedAt: result.providerCreatedAt?.toISOString() || null,
    canonicalReadVerified: true,
  }
}

export async function chargeCurrentScheduledProviderAgreement(
  input: CurrentScheduledAgreementChargeInput
) {
  const amountMinor = assertMinorAmount(input.amountMinor)
  if (amountMinor <= 0) throw new Error("Recurring charge amount must be positive")
  const currency = normalizePaymentCurrency(input.currency)
  const now = new Date()
  const exact = await loadExactAgreement({
    agreementId: input.agreementId,
    locationId: input.locationId,
    amountMinor,
    currency,
    now,
  })
  const environment = paymentProviderRuntimeEnvironment()
  if (exact.account.environment !== environment) {
    throw new ProviderRecurringChargeError(
      "RECURRING_ROUTE_CHANGED",
      "The agreement account is not in the current payment environment"
    )
  }
  const route = await resolvePaymentRouteFromDatabase({
    studioId: exact.agreement.studioId,
    locationId: input.locationId,
    currency,
    purpose: "OFF_SESSION",
    environment,
    at: now,
  })
  if (route.providerAccountId !== exact.account.id) {
    throw new ProviderRecurringChargeError(
      "RECURRING_ROUTE_CHANGED",
      "The renewal route no longer points to the agreement's pinned account"
    )
  }
  const resolver = getPaymentProviderExecutionResolver()
  const execution = await resolver.resolve({
    providerAccountId: exact.account.id,
    expectedStudioId: exact.agreement.studioId,
    locationId: input.locationId,
    purpose: "NEW_PAYMENT",
    requiredCapability: "OFF_SESSION_PAYMENTS",
    now,
  })
  if (
    !execution.adapter.chargeSavedPaymentMethod ||
    !execution.adapter.retrievePayment
  ) {
    throw new ProviderRecurringChargeError(
      "RECURRING_PROVIDER_UNSUPPORTED",
      "The provider cannot safely charge and verify recurring saved methods"
    )
  }
  const storedAuthority = {
    providerCustomerRefId: exact.customer.id,
    providerPaymentMethodRefId: exact.method.id,
    storedPaymentMandateId: exact.mandate.id,
    usage: "RECURRING" as const,
  }
  const reserved = await reserveProviderPaymentOperation({
    studioId: exact.agreement.studioId,
    clientId: exact.clientId,
    amountMinor,
    currency,
    description: input.description,
    origin: input.origin,
    collectionMethod: "CARD_ON_FILE",
    route,
    credentialVersionId: execution.credentialVersionId,
    // Link the exact recurring authority in the same transaction that creates
    // the operation. A concurrent replay must never observe a RESERVED charge
    // in a half-linked state and mistake it for an authority change.
    providerBillingAgreementId: exact.agreement.id,
    operationType: "CHARGE_SAVED_METHOD",
    operationKey: input.operationKey,
    request: {
      payload: input.requestFingerprintPayload,
      providerBillingAgreementId: exact.agreement.id,
      ...storedAuthority,
    },
    requestMetadata: {
      version: 1,
      purpose: "CURRENT_SCHEDULED_RENEWAL",
      locationId: input.locationId,
      providerBillingAgreementId: exact.agreement.id,
      context: input.localMetadata,
    },
    paymentData: {
      ...input.paymentData,
      storedPaymentAuthority: storedAuthority,
    },
  })
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${reserved.operation.id} FOR UPDATE`
    )
    const operation = await tx.paymentOperation.findUnique({
      where: { id: reserved.operation.id },
      select: {
        id: true,
        studioId: true,
        paymentId: true,
        providerAccountId: true,
        providerBillingAgreementId: true,
      },
    })
    if (
      !operation ||
      operation.studioId !== exact.agreement.studioId ||
      operation.paymentId !== reserved.payment.id ||
      operation.providerAccountId !== exact.account.id ||
      (operation.providerBillingAgreementId !== null &&
        operation.providerBillingAgreementId !== exact.agreement.id)
    ) {
      throw new ProviderRecurringChargeError(
        "RECURRING_AGREEMENT_UNAVAILABLE",
        "Recurring operation is linked to a different agreement"
      )
    }
    if (operation.providerBillingAgreementId === null) {
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: { providerBillingAgreementId: exact.agreement.id },
      })
    }
  })
  if (
    reserved.operation.status !== "RESERVED" &&
    reserved.operation.status !== "RETRYABLE_FAILED"
  ) {
    return { ...(await loadResult(reserved.operation.id)), replay: true }
  }
  const expectedParent = exact.agreement.clientBookingPlanId
    ? {
        kind: "CLIENT_BOOKING_PLAN" as const,
        id: exact.agreement.clientBookingPlanId,
      }
    : exact.agreement.vaultSubscriberId
      ? {
          kind: "VAULT_SUBSCRIBER" as const,
          id: exact.agreement.vaultSubscriberId,
        }
      : exact.agreement.vaultBundleSubscriptionId
        ? {
            kind: "VAULT_BUNDLE_SUBSCRIPTION" as const,
            id: exact.agreement.vaultBundleSubscriptionId,
          }
        : null
  const chargeBoundaryCapture: {
    current: ProviderChargeAuthorityBoundary | null
  } = { current: null }
  const claimed = await claimProviderPaymentOperation({
    operationId: reserved.operation.id,
    workerId: `recurring:${reserved.operation.id}`,
    beforeClaim: async (tx, operation) => {
      const decision = await lockAndValidateProviderChargeAuthority(tx, {
        operationId: reserved.operation.id,
        operationKey: reserved.operation.operationKey,
        requestFingerprint: reserved.operation.requestFingerprint,
        idempotencyKey: reserved.operation.idempotencyKey,
        paymentId: reserved.payment.id,
        studioId: exact.agreement.studioId,
        clientId: exact.clientId,
        provider: exact.account.provider,
        providerEnvironment: exact.account.environment,
        providerAccountId: exact.account.id,
        providerAccountScopeId: exact.account.externalMerchantAccountId,
        credentialVersionId:
          reserved.operation.credentialVersionId || execution.credentialVersionId,
        paymentRouteId: reserved.payment.paymentRouteId || route.routeId,
        locationId: input.locationId,
        amountMinor,
        currency,
        description: input.description,
        origin: input.origin,
        providerCustomerId: exact.customer.id,
        externalCustomerId: exact.customer.externalCustomerId,
        providerPaymentMethodId: exact.method.id,
        externalPaymentMethodId: exact.method.externalPaymentMethodId,
        storedPaymentMandateId: exact.mandate.id,
        externalMandateId: exact.mandate.externalMandateId,
        consentVersion: exact.mandate.consentVersion,
        consentTermsTextHash: exact.mandate.termsTextHash,
        consentedAt: exact.mandate.consentedAt,
        mandateExpiresAt: exact.mandate.expiresAt,
        usage: "RECURRING",
        initialPaymentId: exact.mandate.initialPaymentId,
        initialProviderTransactionId:
          exact.mandate.initialProviderTransactionId,
        setupPaymentOperationId: exact.mandate.setupPaymentOperationId,
        setupCredentialVersionId:
          exact.mandate.setupPaymentOperation?.credentialVersionId || null,
        providerBillingAgreementId: exact.agreement.id,
        agreementVersion: exact.agreement.version,
        agreementParent: expectedParent,
        requestPurpose: "CURRENT_SCHEDULED_RENEWAL",
      })
      if (!decision.claim) return decision
      if (input.beforeOperationClaim) {
        const callerDecision = await input.beforeOperationClaim(tx, operation)
        if (!callerDecision.claim) return callerDecision
      }
      chargeBoundaryCapture.current = decision.boundary
      return { claim: true }
    },
  })
  if (!claimed) {
    return { ...(await loadResult(reserved.operation.id)), replay: true }
  }
  const chargeBoundary = chargeBoundaryCapture.current
  if (!chargeBoundary) {
    throw new Error("Recurring charge authority boundary was not captured")
  }

  let pinnedExecution
  try {
    pinnedExecution = await resolver.resolve({
      providerAccountId: exact.account.id,
      credentialVersionId: chargeBoundary.credentialVersionId,
      expectedStudioId: exact.agreement.studioId,
      locationId: input.locationId,
      purpose: "NEW_PAYMENT",
      requiredCapability: "OFF_SESSION_PAYMENTS",
      now: new Date(),
    })
    if (
      pinnedExecution.credentialVersionId !==
        chargeBoundary.credentialVersionId ||
      pinnedExecution.context.account.provider !== chargeBoundary.provider ||
      pinnedExecution.context.account.accountScopeId !==
        chargeBoundary.providerAccountScopeId ||
      !pinnedExecution.adapter.chargeSavedPaymentMethod ||
      !pinnedExecution.adapter.retrievePayment
    ) {
      throw new Error("Provider recurring charge support changed")
    }
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "Provider account is unavailable"
    await recordProviderPaymentOperationOutcome({
      operationId: reserved.operation.id,
      status: "TERMINAL_FAILED",
      errorCode: "PROVIDER_UNAVAILABLE_BEFORE_WRITE",
      errorMessage: message,
    })
    return { ...(await loadResult(reserved.operation.id)), replay: false }
  }

  let written: ProviderPaymentResult | null = null
  let result: ProviderPaymentResult
  try {
    written = assertSavedMethodChargeResult({
      result: await pinnedExecution.adapter.chargeSavedPaymentMethod!(
        pinnedExecution.context,
        {
          localPaymentId: reserved.payment.id,
          amountMinor,
          currency,
          idempotencyKey: chargeBoundary.idempotencyKey,
          description: input.description,
          customerId: chargeBoundary.externalCustomerId,
          paymentMethodId: chargeBoundary.externalPaymentMethodId,
          mandateId:
            chargeBoundary.externalMandateId ||
            chargeBoundary.initialProviderTransactionId,
          storedCredentialUsage: "RECURRING",
          returnUrl: returnUrl(),
          metadata: {
            ...input.metadata,
            paymentId: reserved.payment.id,
            paymentOperationId: reserved.operation.id,
            providerBillingAgreementId: exact.agreement.id,
            studioId: exact.agreement.studioId,
            clientId: exact.clientId,
          },
        }
      ),
      provider: exact.account.provider,
      accountScopeId: exact.account.externalMerchantAccountId,
      amountMinor,
      currency,
    })
    result = assertSavedMethodChargeResult({
      result: await pinnedExecution.adapter.retrievePayment!(
        pinnedExecution.context,
        written.providerPaymentId
      ),
      provider: exact.account.provider,
      accountScopeId: exact.account.externalMerchantAccountId,
      amountMinor,
      currency,
    })
    if (result.providerPaymentId !== written.providerPaymentId) {
      throw new Error("Canonical provider read returned a different payment")
    }
  } catch (error) {
    if (isDefinitiveProviderPaymentFailure(error)) {
      await recordProviderPaymentOperationOutcome({
        operationId: reserved.operation.id,
        status: "TERMINAL_FAILED",
        providerRequestId: error.providerRequestId,
        errorCode: error.failureCode || "PROVIDER_REQUEST_REJECTED",
        errorMessage: error.message.slice(0, 500),
      })
      return { ...(await loadResult(reserved.operation.id)), replay: false }
    }
    const message =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "Provider outcome is unknown"
    await recordProviderPaymentOperationOutcome({
      operationId: reserved.operation.id,
      status: "OUTCOME_UNKNOWN",
      providerResourceId: written?.providerPaymentId || null,
      providerTransactionId: written?.providerPaymentId || null,
      providerChargeId: written?.providerChargeId || null,
      errorCode: "PROVIDER_WRITE_OUTCOME_UNKNOWN",
      errorMessage: message,
    })
    return {
      ...(await loadResult(reserved.operation.id)),
      replay: false,
      outcomeUnknown: true as const,
    }
  }

  const mapped = providerRenewalStatus(result.status)
  try {
    await recordProviderPaymentOperationOutcome({
      operationId: reserved.operation.id,
      status: mapped.operation,
      providerResourceId: result.providerPaymentId,
      providerTransactionId: result.providerPaymentId,
      providerChargeId: result.providerChargeId || null,
      errorCode: result.failureCode || null,
      errorMessage: result.failureMessage || null,
      responseMetadata: responseMetadata(result),
    })
    await db.payment.updateMany({
      where: {
        id: reserved.payment.id,
        providerAccountId: exact.account.id,
        providerTransactionId: result.providerPaymentId,
      },
      data: {
        receiptUrl: result.receiptUrl || null,
        netAmount: result.status === "SUCCEEDED" ? amountMinor : undefined,
      },
    })
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "Provider result could not be recorded safely"
    await recordProviderPaymentOperationOutcome({
      operationId: reserved.operation.id,
      status: "OUTCOME_UNKNOWN",
      providerResourceId: result.providerPaymentId,
      providerTransactionId: result.providerPaymentId,
      providerChargeId: result.providerChargeId || null,
      errorCode: "PROVIDER_RESULT_PERSISTENCE_UNKNOWN",
      errorMessage: message,
    }).catch(() => undefined)
    throw new ProviderRecurringChargeError(
      "RECURRING_CHARGE_OUTCOME_UNKNOWN",
      "The provider responded, but the recurring result could not be stored safely. Do not retry.",
      reserved.operation.id
    )
  }
  return {
    ...(await loadResult(reserved.operation.id)),
    replay: false,
    result,
  }
}
