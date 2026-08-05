import type {
  PaymentOperationStatus,
  PaymentOrigin,
  Prisma,
} from "@prisma/client"
import { db } from "@/lib/db"
import { assertStoredPaymentAuthority } from "./stored-payment-authority"
import {
  claimProviderPaymentOperation,
  recordProviderPaymentOperationOutcome,
  reserveProviderPaymentOperation,
  type ProviderPaymentReservationData,
} from "./payment-operation-service"
import {
  lockAndValidateProviderChargeAuthority,
  type ProviderChargeAuthorityBoundary,
} from "./provider-charge-authority-boundary"
import type { JsonValue } from "./payment-operations"
import type { ResolvedPaymentRoute } from "./payment-routing"
import { getPaymentProviderExecutionResolver } from "./provider-platform-runtime"
import type { CheckoutPurpose } from "./checkout-contract"
import {
  assertMinorAmount,
  normalizePaymentCurrency,
  type ProviderPaymentResult,
} from "./provider-types"

export class ProviderSavedMethodChargeError extends Error {
  constructor(
    readonly code:
      | "SAVED_METHOD_AUTHORITY_MISSING"
      | "SAVED_METHOD_AUTHORITY_AMBIGUOUS"
      | "SAVED_METHOD_UNSUPPORTED"
      | "SAVED_METHOD_OUTCOME_UNKNOWN",
    message: string
  ) {
    super(message)
    this.name = "ProviderSavedMethodChargeError"
  }
}

type ChargeInput = Readonly<{
  studioId: string
  clientId: string
  initiatedByUserId?: string | null
  locationId: string | null
  amountMinor: number
  currency: string
  description: string
  origin: PaymentOrigin
  purpose: Extract<CheckoutPurpose, "STORE_ORDER" | "MANUAL_CUSTOMER_ACTION">
  operationKey: string
  route: ResolvedPaymentRoute
  metadata: Readonly<Record<string, string>>
  requestFingerprintPayload: JsonValue
  localMetadata?: Prisma.InputJsonValue
  paymentData?: Omit<ProviderPaymentReservationData, "storedPaymentAuthority">
}>

function operationStatus(status: ProviderPaymentResult["status"]): PaymentOperationStatus {
  switch (status) {
    case "SUCCEEDED":
      return "SUCCEEDED"
    case "FAILED":
      return "TERMINAL_FAILED"
    case "CANCELED":
      return "CANCELED"
    case "REQUIRES_ACTION":
      return "REQUIRES_ACTION"
    case "PROCESSING":
      return "IN_PROGRESS"
  }
}

function exactResult(input: {
  result: ProviderPaymentResult
  route: ResolvedPaymentRoute
  amountMinor: number
  currency: string
  expectedProviderPaymentId?: string | null
}) {
  if (
    input.result.provider !== input.route.provider ||
    input.result.accountScopeId !== input.route.externalMerchantAccountId ||
    input.result.amountMinor !== input.amountMinor ||
    normalizePaymentCurrency(input.result.currency) !== input.currency ||
    !input.result.providerPaymentId ||
    (input.expectedProviderPaymentId &&
      input.result.providerPaymentId !== input.expectedProviderPaymentId)
  ) {
    throw new Error("Provider response does not match the pinned saved-method payment")
  }
  return input.result
}

function providerReturnUrl() {
  const configured = process.env.PAYMENT_CHECKOUT_BASE_URL?.trim()
  if (!configured) return "https://thecurrent.app/payments/stored-method"
  const url = new URL("/payments/stored-method", configured)
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ProviderSavedMethodChargeError(
      "SAVED_METHOD_UNSUPPORTED",
      "Payment return URL is not configured securely"
    )
  }
  return url.toString()
}

async function selectStoredAuthority(input: {
  studioId: string
  clientId: string
  providerAccountId: string
}) {
  const candidates = await db.storedPaymentMandate.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      providerAccountId: input.providerAccountId,
      usage: "UNSCHEDULED",
      status: "ACTIVE",
      consentedAt: { not: null },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      providerCustomer: { status: "ACTIVE" },
      providerPaymentMethod: { status: "ACTIVE", reusable: true },
    },
    include: {
      providerAccount: true,
      providerCustomer: true,
      providerPaymentMethod: true,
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
    orderBy: [{ consentVersion: "desc" }, { consentedAt: "desc" }],
  })
  const newestByMethodMap = new Map<string, (typeof candidates)[number]>()
  for (const candidate of candidates) {
    if (!newestByMethodMap.has(candidate.providerPaymentMethodId)) {
      newestByMethodMap.set(candidate.providerPaymentMethodId, candidate)
    }
  }
  const newestByMethod = [...newestByMethodMap.values()]
  if (newestByMethod.length === 0) {
    throw new ProviderSavedMethodChargeError(
      "SAVED_METHOD_AUTHORITY_MISSING",
      "This client has no verified saved payment method for the selected provider account"
    )
  }
  const defaultMethods = newestByMethod.filter(
    (candidate) => candidate.providerPaymentMethod.isDefault
  )
  const authority = newestByMethod.length === 1
    ? newestByMethod[0]
    : defaultMethods.length === 1
      ? defaultMethods[0]
      : null
  if (!authority) {
    throw new ProviderSavedMethodChargeError(
      "SAVED_METHOD_AUTHORITY_AMBIGUOUS",
      "More than one saved payment method is active; choose a default before charging"
    )
  }
  if (authority.providerPaymentMethod.expiryYear && authority.providerPaymentMethod.expiryMonth) {
    const now = new Date()
    const expiryBoundary = new Date(
      Date.UTC(
        authority.providerPaymentMethod.expiryYear,
        authority.providerPaymentMethod.expiryMonth,
        1
      )
    )
    if (expiryBoundary <= now) {
      throw new ProviderSavedMethodChargeError(
        "SAVED_METHOD_AUTHORITY_MISSING",
        "The saved payment method has expired"
      )
    }
  }
  assertStoredPaymentAuthority({
    authority: {
      provider: authority.providerAccount.provider,
      providerAccountId: authority.providerAccountId,
      providerAccountScopeId:
        authority.providerAccount.externalMerchantAccountId,
      studioId: authority.studioId,
      clientId: authority.clientId,
      providerCustomerRefId: authority.providerCustomerId,
      externalProviderCustomerId:
        authority.providerCustomer.externalCustomerId,
      providerPaymentMethodRefId: authority.providerPaymentMethodId,
      externalProviderPaymentMethodId:
        authority.providerPaymentMethod.externalPaymentMethodId,
      mandateId: authority.id,
      mandateStatus: authority.status,
      mandateUsage: authority.usage,
      consentVersion: authority.consentVersion,
      termsTextHash: authority.termsTextHash,
      consentedAt: authority.consentedAt,
      expiresAt: authority.expiresAt,
      initialPaymentId: authority.initialPaymentId,
      initialPaymentStatus: authority.initialPayment?.status || null,
      initialProviderTransactionId: authority.initialProviderTransactionId,
      setupPaymentOperationId: authority.setupPaymentOperationId,
      setupOperation: authority.setupPaymentOperation
        ? {
            id: authority.setupPaymentOperation.id,
            type: authority.setupPaymentOperation.type,
            status: authority.setupPaymentOperation.status,
            studioId: authority.setupPaymentOperation.studioId,
            providerAccountId:
              authority.setupPaymentOperation.providerAccountId,
            providerResourceId:
              authority.setupPaymentOperation.providerResourceId,
            credentialProviderAccountId:
              authority.setupPaymentOperation.credentialVersion
                ?.providerAccountId || null,
            requestMetadata:
              authority.setupPaymentOperation.requestMetadata,
            responseMetadata:
              authority.setupPaymentOperation.responseMetadata,
          }
        : null,
      paymentMethodStatus: authority.providerPaymentMethod.status,
      paymentMethodReusable: authority.providerPaymentMethod.reusable,
    },
    expectedProvider: authority.providerAccount.provider,
    expectedProviderAccountId: input.providerAccountId,
    expectedClientId: input.clientId,
    requiredUsage: "UNSCHEDULED",
  })
  if (
    authority.initialPaymentId &&
    (authority.initialPayment?.providerAccountId !== input.providerAccountId ||
      authority.initialPayment.providerTransactionId !==
        authority.initialProviderTransactionId ||
      authority.initialPayment.refunds.length > 0)
  ) {
    throw new ProviderSavedMethodChargeError(
      "SAVED_METHOD_AUTHORITY_MISSING",
      "The saved payment method's original payment is no longer valid authority"
    )
  }
  return authority
}

async function loadChargeResult(operationId: string) {
  const operation = await db.paymentOperation.findUnique({
    where: { id: operationId },
    include: { payment: true },
  })
  if (!operation?.payment) throw new Error("Saved-method payment operation was not found")
  return {
    operationId: operation.id,
    payment: operation.payment,
    status: operation.status,
  }
}

export async function chargeProviderSavedPaymentMethod(input: ChargeInput) {
  const amountMinor = assertMinorAmount(input.amountMinor)
  if (amountMinor <= 0) throw new Error("Saved-method charge amount must be positive")
  const currency = normalizePaymentCurrency(input.currency)
  if (
    input.route.studioId !== input.studioId ||
    input.route.locationId !== input.locationId ||
    input.route.currency !== currency ||
    input.route.purpose !== "OFF_SESSION"
  ) {
    throw new Error("Saved-method charge route does not match the requested scope")
  }

  const resolver = getPaymentProviderExecutionResolver()
  const execution = await resolver.resolve({
    providerAccountId: input.route.providerAccountId,
    expectedStudioId: input.studioId,
    locationId: input.locationId,
    purpose: "NEW_PAYMENT",
    requiredCapability: "OFF_SESSION_PAYMENTS",
  })
  if (!execution.adapter.chargeSavedPaymentMethod || !execution.adapter.retrievePayment) {
    throw new ProviderSavedMethodChargeError(
      "SAVED_METHOD_UNSUPPORTED",
      "This provider cannot safely charge and verify a saved payment method"
    )
  }
  const authority = await selectStoredAuthority({
    studioId: input.studioId,
    clientId: input.clientId,
    providerAccountId: input.route.providerAccountId,
  })
  const returnUrl = providerReturnUrl()
  const reserved = await reserveProviderPaymentOperation({
    studioId: input.studioId,
    clientId: input.clientId,
    initiatedByUserId: input.initiatedByUserId,
    amountMinor,
    currency,
    description: input.description,
    origin: input.origin,
    collectionMethod: "CARD_ON_FILE",
    route: input.route,
    credentialVersionId: execution.credentialVersionId,
    operationType: "CHARGE_SAVED_METHOD",
    operationKey: input.operationKey,
    request: {
      payload: input.requestFingerprintPayload,
      providerCustomerRefId: authority.providerCustomerId,
      providerPaymentMethodRefId: authority.providerPaymentMethodId,
      storedPaymentMandateId: authority.id,
    },
    requestMetadata: {
      version: 1,
      purpose: input.purpose,
      clientReturnUrl: returnUrl,
      clientCancelUrl: null,
      locationId: input.locationId,
      context: input.localMetadata,
      storedPaymentMandateId: authority.id,
    },
    paymentData: {
      ...input.paymentData,
      storedPaymentAuthority: {
        providerCustomerRefId: authority.providerCustomerId,
        providerPaymentMethodRefId: authority.providerPaymentMethodId,
        storedPaymentMandateId: authority.id,
        usage: "UNSCHEDULED",
      },
    },
  })
  if (
    reserved.replay &&
    reserved.operation.status !== "RESERVED" &&
    reserved.operation.status !== "RETRYABLE_FAILED"
  ) {
    return { ...(await loadChargeResult(reserved.operation.id)), replay: true }
  }
  const chargeBoundaryCapture: {
    current: ProviderChargeAuthorityBoundary | null
  } = { current: null }
  const claimed = await claimProviderPaymentOperation({
    operationId: reserved.operation.id,
    workerId: `saved-method:${reserved.operation.id}`,
    beforeClaim: async (tx) => {
      const decision = await lockAndValidateProviderChargeAuthority(tx, {
        operationId: reserved.operation.id,
        operationKey: reserved.operation.operationKey,
        requestFingerprint: reserved.operation.requestFingerprint,
        idempotencyKey: reserved.operation.idempotencyKey,
        paymentId: reserved.payment.id,
        studioId: input.studioId,
        clientId: input.clientId,
        provider: input.route.provider,
        providerEnvironment: input.route.environment,
        providerAccountId: input.route.providerAccountId,
        providerAccountScopeId: input.route.externalMerchantAccountId,
        credentialVersionId:
          reserved.operation.credentialVersionId || execution.credentialVersionId,
        paymentRouteId: reserved.payment.paymentRouteId || input.route.routeId,
        locationId: input.locationId,
        amountMinor,
        currency,
        description: input.description,
        origin: input.origin,
        providerCustomerId: authority.providerCustomerId,
        externalCustomerId: authority.providerCustomer.externalCustomerId,
        providerPaymentMethodId: authority.providerPaymentMethodId,
        externalPaymentMethodId:
          authority.providerPaymentMethod.externalPaymentMethodId,
        storedPaymentMandateId: authority.id,
        externalMandateId: authority.externalMandateId,
        consentVersion: authority.consentVersion,
        consentTermsTextHash: authority.termsTextHash,
        consentedAt: authority.consentedAt,
        mandateExpiresAt: authority.expiresAt,
        usage: "UNSCHEDULED",
        initialPaymentId: authority.initialPaymentId,
        initialProviderTransactionId:
          authority.initialProviderTransactionId,
        setupPaymentOperationId: authority.setupPaymentOperationId,
        setupCredentialVersionId:
          authority.setupPaymentOperation?.credentialVersionId || null,
        providerBillingAgreementId: null,
        agreementVersion: null,
        agreementParent: null,
        requestPurpose: input.purpose,
      })
      if (!decision.claim) return decision
      chargeBoundaryCapture.current = decision.boundary
      return { claim: true }
    },
  })
  if (!claimed) {
    return { ...(await loadChargeResult(reserved.operation.id)), replay: true }
  }
  const chargeBoundary = chargeBoundaryCapture.current
  if (!chargeBoundary) {
    throw new Error("Saved-method charge authority boundary was not captured")
  }

  let pinnedExecution
  try {
    pinnedExecution = await resolver.resolve({
      providerAccountId: input.route.providerAccountId,
      credentialVersionId: chargeBoundary.credentialVersionId,
      expectedStudioId: input.studioId,
      locationId: input.locationId,
      purpose: "PINNED_OPERATION",
      requiredCapability: "OFF_SESSION_PAYMENTS",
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
      throw new Error("Pinned saved-method provider execution changed")
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "Provider account is unavailable"
    await recordProviderPaymentOperationOutcome({
      operationId: reserved.operation.id,
      status: "TERMINAL_FAILED",
      errorCode: "PROVIDER_UNAVAILABLE_BEFORE_WRITE",
      errorMessage: message,
    })
    return { ...(await loadChargeResult(reserved.operation.id)), replay: false }
  }

  let providerResult: ProviderPaymentResult
  let writtenResult: ProviderPaymentResult | null = null
  try {
    const written = exactResult({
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
          storedCredentialUsage: "UNSCHEDULED",
          returnUrl,
          metadata: {
            ...input.metadata,
            paymentId: reserved.payment.id,
            studioId: input.studioId,
            clientId: input.clientId,
            paymentOperationId: reserved.operation.id,
          },
        }
      ),
      route: input.route,
      amountMinor,
      currency,
    })
    writtenResult = written
    providerResult = exactResult({
      result: await pinnedExecution.adapter.retrievePayment!(
        pinnedExecution.context,
        written.providerPaymentId
      ),
      route: input.route,
      amountMinor,
      currency,
      expectedProviderPaymentId: written.providerPaymentId,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "Provider outcome is unknown"
    await recordProviderPaymentOperationOutcome({
      operationId: reserved.operation.id,
      status: "OUTCOME_UNKNOWN",
      providerResourceId: writtenResult?.providerPaymentId || null,
      providerTransactionId: writtenResult?.providerPaymentId || null,
      providerChargeId: writtenResult?.providerChargeId || null,
      errorCode: "PROVIDER_WRITE_OUTCOME_UNKNOWN",
      errorMessage: message,
    })
    return {
      ...(await loadChargeResult(reserved.operation.id)),
      replay: false,
      outcomeUnknown: true,
    }
  }

  try {
    await recordProviderPaymentOperationOutcome({
      operationId: reserved.operation.id,
      status: operationStatus(providerResult.status),
      providerResourceId: providerResult.providerPaymentId,
      providerTransactionId: providerResult.providerPaymentId,
      providerChargeId: providerResult.providerChargeId || null,
      errorCode: providerResult.failureCode || null,
      errorMessage: providerResult.failureMessage || null,
      responseMetadata: {
        version: 1,
        providerStatus: providerResult.status,
        receiptUrl: providerResult.receiptUrl || null,
        requiresActionUrl: providerResult.requiresActionUrl || null,
        customerId: providerResult.customerId || null,
        paymentMethodId: providerResult.paymentMethodId || null,
        mandateId: providerResult.mandateId || null,
        canonicalReadVerified: true,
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
      providerResourceId: providerResult.providerPaymentId,
      providerTransactionId: providerResult.providerPaymentId,
      providerChargeId: providerResult.providerChargeId || null,
      errorCode: "PROVIDER_RESULT_PERSISTENCE_FAILED",
      errorMessage: message,
    }).catch(() => undefined)
    throw new ProviderSavedMethodChargeError(
      "SAVED_METHOD_OUTCOME_UNKNOWN",
      "The provider responded, but the result could not be recorded safely. Do not retry until reconciled."
    )
  }
  return {
    ...(await loadChargeResult(reserved.operation.id)),
    replay: false,
    providerResult,
  }
}
