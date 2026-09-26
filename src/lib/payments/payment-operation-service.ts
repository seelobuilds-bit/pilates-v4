import {
  Prisma,
  type PaymentCollectionMethod,
  type PaymentOperationStatus,
  type PaymentOperationType,
  type PaymentOrigin,
  type PaymentStatus,
} from "@prisma/client"
import { db } from "@/lib/db"
import { membershipArrangementStatusAfterCheckoutAbandonment } from "@/lib/payments/membership-arrangement-checkout-access"
import { toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import type { ResolvedPaymentRoute } from "./payment-routing"
import {
  assertPaymentOperationReplayMatches,
  buildProviderIdempotencyKey,
  canClaimPaymentOperation,
  createPaymentOperationIdentity,
  createPaymentOperationLease,
  createPaymentOperationReservation,
  type JsonValue,
} from "./payment-operations"
import { assertMinorAmount, normalizePaymentCurrency } from "./provider-types"
import { assertStoredPaymentAuthority } from "./stored-payment-authority"

export type ProviderPaymentReservationData = {
  subtotalAmountMinor?: number
  discountAmountMinor?: number
  bookingCashAllocations?: Prisma.InputJsonValue
  bookingSettlementPlan?: Prisma.InputJsonValue
  bookingSettlementPlanHash?: string
  promotionRedemptionId?: string | null
  initialProviderCustomerRefId?: string
  merchOrder?: {
    orderId: string
    locationId: string | null
    amountMinor: number
    currency: string
    settlementPlanHash: string
  }
  storedPaymentAuthority?: {
    providerCustomerRefId: string
    providerPaymentMethodRefId: string
    storedPaymentMandateId: string
    usage: "RECURRING" | "UNSCHEDULED"
  }
}

export type ProviderPaymentReplayLookupInput = {
  studioId: string
  clientId: string
  locationId?: string | null
  amountMinor: number
  currency: string
  description: string
  origin: PaymentOrigin
  collectionMethod: PaymentCollectionMethod
  operationType: PaymentOperationType
  operationKey: string
  request: JsonValue
  paymentData?: ProviderPaymentReservationData
}

export type StoredProviderPaymentReplay = {
  id: string
  studioId: string
  providerAccountId: string
  credentialVersionId: string | null
  operationKey: string
  requestFingerprint: string
  type: PaymentOperationType
  status: PaymentOperationStatus
  idempotencyKey: string | null
  amountMinor: number | null
  currency: string | null
  payment: {
    id: string
    studioId: string
    clientId: string
    status: PaymentStatus
    amount: number
    amountMinor: number | null
    currency: string
    description: string | null
    origin: PaymentOrigin
    collectionMethod: PaymentCollectionMethod
    locationId: string | null
    providerAccountId: string | null
    paymentRouteId: string | null
    bookingSettlementPlanHash: string | null
    providerCustomerRefId: string | null
    providerPaymentMethodRefId: string | null
    merchOrder: { id: string } | null
  } | null
}

export type ReservedProviderPayment = {
  payment: {
    id: string
    status: PaymentStatus
    providerAccountId: string | null
    paymentRouteId: string | null
    locationId: string | null
    bookingSettlementPlanHash: string | null
  }
  operation: {
    id: string
    operationKey: string
    requestFingerprint: string
    status: PaymentOperationStatus
    idempotencyKey: string | null
    credentialVersionId: string | null
  }
  replay: boolean
}

const providerPaymentReplaySelect = {
  id: true,
  studioId: true,
  providerAccountId: true,
  credentialVersionId: true,
  operationKey: true,
  requestFingerprint: true,
  type: true,
  status: true,
  idempotencyKey: true,
  amountMinor: true,
  currency: true,
  payment: {
    select: {
      id: true,
      studioId: true,
      clientId: true,
      status: true,
      amount: true,
      amountMinor: true,
      currency: true,
      description: true,
      origin: true,
      collectionMethod: true,
      locationId: true,
      providerAccountId: true,
      paymentRouteId: true,
      bookingSettlementPlanHash: true,
      providerCustomerRefId: true,
      providerPaymentMethodRefId: true,
      merchOrder: { select: { id: true } },
    },
  },
} satisfies Prisma.PaymentOperationSelect

export function paymentStatusForOperationStatus(status: PaymentOperationStatus): PaymentStatus {
  switch (status) {
    case "SUCCEEDED":
      return "SUCCEEDED"
    case "TERMINAL_FAILED":
    case "CANCELED":
      return "FAILED"
    case "RESERVED":
      return "PENDING"
    case "IN_PROGRESS":
    case "REQUIRES_ACTION":
    case "RETRYABLE_FAILED":
    case "OUTCOME_UNKNOWN":
      return "PROCESSING"
  }
}

export function assertStudioOperationReplayAccount(input: {
  existingStudioId: string
  requestedStudioId: string
  existingProviderAccountId: string
  requestedProviderAccountId: string
  existingOperationKey: string
  requestedOperationKey: string
  allowPinnedProviderAccount?: boolean
}) {
  if (
    input.existingStudioId !== input.requestedStudioId ||
    input.existingOperationKey !== input.requestedOperationKey
  ) {
    throw new Error("The replayed payment operation identity does not match")
  }
  if (
    input.existingProviderAccountId !== input.requestedProviderAccountId &&
    !input.allowPinnedProviderAccount
  ) {
    throw new Error(
      "This payment attempt is already pinned to a different provider account"
    )
  }
}

function storedPaymentAmountMinor(payment: NonNullable<StoredProviderPaymentReplay["payment"]>) {
  const amountMinor = payment.amountMinor ?? payment.amount
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new Error("The replayed payment amount is invalid")
  }
  return amountMinor
}

export function assertProviderPaymentReplayMatchesRequest(input: {
  existing: StoredProviderPaymentReplay
  requested: ProviderPaymentReplayLookupInput
  validateRequestedProviderReferences?: boolean
}) {
  const identity = createPaymentOperationIdentity({
    operationKey: input.requested.operationKey,
    request: input.requested.request,
  })
  if (
    input.existing.studioId !== input.requested.studioId ||
    input.existing.operationKey !== identity.operationKey
  ) {
    throw new Error("The replayed payment operation identity does not match")
  }
  assertPaymentOperationReplayMatches(
    input.existing.requestFingerprint,
    identity.requestFingerprint
  )

  const payment = input.existing.payment
  if (!payment) throw new Error("The replayed payment operation has no payment")
  const amountMinor = assertMinorAmount(input.requested.amountMinor)
  const currency = normalizePaymentCurrency(input.requested.currency)
  if (
    input.existing.type !== input.requested.operationType ||
    payment.studioId !== input.requested.studioId ||
    payment.clientId !== input.requested.clientId ||
    payment.providerAccountId !== input.existing.providerAccountId ||
    !input.existing.credentialVersionId ||
    storedPaymentAmountMinor(payment) !== amountMinor ||
    (input.existing.amountMinor !== null && input.existing.amountMinor !== amountMinor) ||
    normalizePaymentCurrency(payment.currency) !== currency ||
    (input.existing.currency !== null &&
      normalizePaymentCurrency(input.existing.currency) !== currency) ||
    payment.description !== input.requested.description ||
    payment.origin !== input.requested.origin ||
    payment.collectionMethod !== input.requested.collectionMethod ||
    payment.locationId !== (input.requested.locationId ?? null)
  ) {
    throw new Error("The replayed payment does not match the original checkout request")
  }
  if (
    input.requested.paymentData?.bookingSettlementPlanHash &&
    payment.bookingSettlementPlanHash !==
      input.requested.paymentData.bookingSettlementPlanHash
  ) {
    throw new Error("The replayed payment settlement plan does not match")
  }
  if (
    input.requested.paymentData?.merchOrder &&
    payment.merchOrder?.id !== input.requested.paymentData.merchOrder.orderId
  ) {
    throw new Error("The replayed store order does not match the pinned payment")
  }
  if (!input.validateRequestedProviderReferences) return
  if (
    input.requested.paymentData?.initialProviderCustomerRefId &&
    payment.providerCustomerRefId !==
      input.requested.paymentData.initialProviderCustomerRefId
  ) {
    throw new Error("The replayed provider customer does not match")
  }
  if (
    input.requested.paymentData?.storedPaymentAuthority &&
    (payment.providerCustomerRefId !==
      input.requested.paymentData.storedPaymentAuthority.providerCustomerRefId ||
      payment.providerPaymentMethodRefId !==
        input.requested.paymentData.storedPaymentAuthority.providerPaymentMethodRefId)
  ) {
    throw new Error("The replayed stored payment authority does not match")
  }
}

function reservedProviderPaymentReplay(
  existing: StoredProviderPaymentReplay
): ReservedProviderPayment {
  if (!existing.payment) {
    throw new Error("The replayed payment operation has no payment")
  }
  return {
    payment: {
      id: existing.payment.id,
      status: existing.payment.status,
      providerAccountId: existing.payment.providerAccountId,
      paymentRouteId: existing.payment.paymentRouteId,
      locationId: existing.payment.locationId,
      bookingSettlementPlanHash: existing.payment.bookingSettlementPlanHash,
    },
    operation: {
      id: existing.id,
      operationKey: existing.operationKey,
      requestFingerprint: existing.requestFingerprint,
      status: existing.status,
      idempotencyKey: existing.idempotencyKey,
      credentialVersionId: existing.credentialVersionId,
    },
    replay: true,
  }
}

export async function findProviderPaymentOperationReplay(
  input: ProviderPaymentReplayLookupInput
): Promise<ReservedProviderPayment | null> {
  const identity = createPaymentOperationIdentity({
    operationKey: input.operationKey,
    request: input.request,
  })
  const existing = await db.paymentOperation.findFirst({
    where: {
      studioId: input.studioId,
      operationKey: identity.operationKey,
    },
    select: providerPaymentReplaySelect,
  })
  if (!existing) return null
  assertProviderPaymentReplayMatchesRequest({
    existing,
    requested: input,
  })
  return reservedProviderPaymentReplay(existing)
}

type ReserveProviderPaymentOperationInput = ProviderPaymentReplayLookupInput & {
  initiatedByUserId?: string | null
  route: ResolvedPaymentRoute
  credentialVersionId: string
  providerBillingAgreementId?: string | null
  requestMetadata?: Prisma.InputJsonValue
  allowPinnedAccountReplay?: boolean
}

export async function reserveProviderPaymentOperation(
  input: ReserveProviderPaymentOperationInput
): Promise<ReservedProviderPayment> {
  const amountMinor = assertMinorAmount(input.amountMinor)
  const currency = normalizePaymentCurrency(input.currency)
  const reservation = createPaymentOperationReservation({
    providerAccountId: input.route.providerAccountId,
    operationKey: input.operationKey,
    request: input.request,
  })
  const idempotencyKey = buildProviderIdempotencyKey(reservation.operationKey)

  try {
    return await db.$transaction(async (tx) => {
      const route = await tx.paymentRoute.findFirst({
        where: {
          id: input.route.routeId,
          studioId: input.studioId,
          providerAccountId: input.route.providerAccountId,
          version: input.route.routeVersion,
          status: "ACTIVE",
          effectiveFrom: { lte: new Date() },
          OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: new Date() } }],
        },
        include: { providerAccount: true },
      })
      if (
        !route ||
        route.providerAccount.ownership !== "STUDIO_OWNED" ||
        route.providerAccount.status !== "ACTIVE" ||
        !route.providerAccount.acceptsNewPayments
      ) {
        throw new Error("The pinned studio-owned payment route is no longer active")
      }
      const credential = await tx.paymentProviderCredentialVersion.findFirst({
        where: {
          id: input.credentialVersionId,
          providerAccountId: route.providerAccountId,
          status: "ACTIVE",
          validFrom: { lte: new Date() },
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        select: { id: true },
      })
      if (!credential) throw new Error("The payment provider credential is unavailable")

      const existingOperation = await tx.paymentOperation.findFirst({
        where: {
          studioId: input.studioId,
          operationKey: reservation.operationKey,
        },
        select: providerPaymentReplaySelect,
      })
      if (existingOperation?.payment) {
        assertStudioOperationReplayAccount({
          existingStudioId: existingOperation.studioId,
          requestedStudioId: input.studioId,
          existingProviderAccountId: existingOperation.providerAccountId,
          requestedProviderAccountId: reservation.providerAccountId,
          existingOperationKey: existingOperation.operationKey,
          requestedOperationKey: reservation.operationKey,
          allowPinnedProviderAccount: input.allowPinnedAccountReplay,
        })
        assertProviderPaymentReplayMatchesRequest({
          existing: existingOperation,
          requested: {
            ...input,
            locationId: input.locationId ?? input.route.locationId,
          },
          validateRequestedProviderReferences:
            !input.allowPinnedAccountReplay ||
            existingOperation.providerAccountId === reservation.providerAccountId,
        })
        return reservedProviderPaymentReplay(existingOperation)
      }

      const merchOrderLink = input.paymentData?.merchOrder
      if (merchOrderLink) {
        if (
          merchOrderLink.locationId !== route.locationId ||
          merchOrderLink.amountMinor !== amountMinor ||
          normalizePaymentCurrency(merchOrderLink.currency) !== currency ||
          !/^[a-f0-9]{64}$/.test(merchOrderLink.settlementPlanHash)
        ) {
          throw new Error("Store order route, amount, currency, or settlement identity changed")
        }
        const merchOrder = await tx.merchOrder.findFirst({
          where: {
            id: merchOrderLink.orderId,
            store: { studioId: input.studioId },
            clientId: input.clientId,
            paymentId: null,
            paymentStatus: "pending",
            status: "PENDING",
          },
          select: { id: true, total: true },
        })
        if (
          !merchOrder ||
          toMinorCurrencyAmount(merchOrder.total, currency) !== amountMinor
        ) {
          throw new Error("Pending store order does not match the payment reservation")
        }
      }

      const authorityInput = input.paymentData?.storedPaymentAuthority
      let storedAuthority: {
        customerId: string
        paymentMethodId: string
      } | null = null
      if (authorityInput) {
        const mandate = await tx.storedPaymentMandate.findFirst({
          where: {
            id: authorityInput.storedPaymentMandateId,
            providerAccountId: route.providerAccountId,
            studioId: input.studioId,
            clientId: input.clientId,
            providerCustomerId: authorityInput.providerCustomerRefId,
            providerPaymentMethodId: authorityInput.providerPaymentMethodRefId,
            usage: authorityInput.usage,
          },
          include: {
            providerCustomer: true,
            providerPaymentMethod: true,
            initialPayment: {
              select: {
                id: true,
                status: true,
                providerAccountId: true,
                providerTransactionId: true,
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
                credentialVersion: {
                  select: { providerAccountId: true },
                },
              },
            },
          },
        })
        if (!mandate) throw new Error("Stored payment authority was not found in this provider account")
        if (
          mandate.providerPaymentMethod.expiryYear &&
          mandate.providerPaymentMethod.expiryMonth &&
          new Date(
            Date.UTC(
              mandate.providerPaymentMethod.expiryYear,
              mandate.providerPaymentMethod.expiryMonth,
              1
            )
          ) <= new Date()
        ) {
          throw new Error("Stored payment method has expired")
        }
        assertStoredPaymentAuthority({
          authority: {
            provider: route.providerAccount.provider,
            providerAccountId: mandate.providerAccountId,
            providerAccountScopeId:
              route.providerAccount.externalMerchantAccountId,
            studioId: mandate.studioId,
            clientId: mandate.clientId,
            providerCustomerRefId: mandate.providerCustomerId,
            externalProviderCustomerId:
              mandate.providerCustomer.externalCustomerId,
            providerPaymentMethodRefId: mandate.providerPaymentMethodId,
            externalProviderPaymentMethodId:
              mandate.providerPaymentMethod.externalPaymentMethodId,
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
            paymentMethodStatus: mandate.providerPaymentMethod.status,
            paymentMethodReusable: mandate.providerPaymentMethod.reusable,
          },
          expectedProvider: route.providerAccount.provider,
          expectedProviderAccountId: route.providerAccountId,
          expectedClientId: input.clientId,
          requiredUsage: authorityInput.usage,
        })
        if (
          mandate.providerCustomer.studioId !== input.studioId ||
          mandate.providerCustomer.clientId !== input.clientId ||
          mandate.providerCustomer.status !== "ACTIVE" ||
          mandate.providerPaymentMethod.studioId !== input.studioId ||
          mandate.providerPaymentMethod.clientId !== input.clientId ||
          mandate.providerPaymentMethod.providerCustomerId !== mandate.providerCustomer.id ||
          (Boolean(mandate.initialPaymentId) &&
            (mandate.initialPayment?.providerAccountId !==
              route.providerAccountId ||
              mandate.initialPayment?.providerTransactionId !==
                mandate.initialProviderTransactionId))
        ) {
          throw new Error("Stored payment customer and method do not share the pinned provider scope")
        }
        storedAuthority = {
          customerId: mandate.providerCustomer.id,
          paymentMethodId: mandate.providerPaymentMethod.id,
        }
      }

      let initialProviderCustomerRefId = storedAuthority?.customerId || null
      if (input.paymentData?.initialProviderCustomerRefId) {
        const providerCustomer = await tx.providerCustomer.findFirst({
          where: {
            id: input.paymentData.initialProviderCustomerRefId,
            providerAccountId: route.providerAccountId,
            studioId: input.studioId,
            clientId: input.clientId,
            status: "ACTIVE",
          },
          select: { id: true },
        })
        if (!providerCustomer) {
          throw new Error(
            "The recurring checkout provider customer was not found in the pinned account"
          )
        }
        if (
          initialProviderCustomerRefId &&
          initialProviderCustomerRefId !== providerCustomer.id
        ) {
          throw new Error("Stored payment authority and initial customer do not match")
        }
        initialProviderCustomerRefId = providerCustomer.id
      }

      const payment = await tx.payment.create({
        data: {
          studioId: input.studioId,
          clientId: input.clientId,
          initiatedByUserId: input.initiatedByUserId || null,
          amount: amountMinor,
          amountMinor,
          currency,
          description: input.description,
          status: "PENDING",
          origin: input.origin,
          collectionMethod: input.collectionMethod,
          provider: route.providerAccount.provider,
          providerAccountId: route.providerAccountId,
          paymentRouteId: route.id,
          locationId: route.locationId,
          providerCustomerRefId: initialProviderCustomerRefId,
          providerPaymentMethodRefId: storedAuthority?.paymentMethodId,
          subtotalAmount: input.paymentData?.subtotalAmountMinor,
          discountAmount: input.paymentData?.discountAmountMinor,
          bookingCashAllocations: input.paymentData?.bookingCashAllocations,
          bookingSettlementPlan: input.paymentData?.bookingSettlementPlan,
          bookingSettlementPlanHash: input.paymentData?.bookingSettlementPlanHash,
          stripeConnectedAccountId:
            route.providerAccount.provider === "STRIPE"
              ? route.providerAccount.externalMerchantAccountId
              : null,
          stripeProcessor: "PRIMARY",
        },
        select: {
          id: true,
          status: true,
          providerAccountId: true,
          paymentRouteId: true,
          locationId: true,
          bookingSettlementPlanHash: true,
        },
      })
      if (input.paymentData?.promotionRedemptionId) {
        const attached = await tx.promotionRedemption.updateMany({
          where: {
            id: input.paymentData.promotionRedemptionId,
            studioId: input.studioId,
            clientId: input.clientId,
            status: "RESERVED",
            paymentId: null,
          },
          data: { paymentId: payment.id },
        })
        if (attached.count !== 1) {
          throw new Error("Discount reservation could not be attached to payment")
        }
      }
      const operation = await tx.paymentOperation.create({
        data: {
          providerAccountId: route.providerAccountId,
          credentialVersionId: credential.id,
          providerBillingAgreementId:
            input.providerBillingAgreementId || null,
          studioId: input.studioId,
          paymentId: payment.id,
          operationKey: reservation.operationKey,
          type: input.operationType,
          status: "RESERVED",
          requestFingerprint: reservation.requestFingerprint,
          idempotencyKey,
          amountMinor,
          currency,
          requestMetadata: input.requestMetadata,
        },
        select: {
          id: true,
          operationKey: true,
          requestFingerprint: true,
          status: true,
          idempotencyKey: true,
          credentialVersionId: true,
        },
      })
      if (merchOrderLink) {
        const linked = await tx.merchOrder.updateMany({
          where: {
            id: merchOrderLink.orderId,
            paymentId: null,
            paymentStatus: "pending",
            status: "PENDING",
          },
          data: { paymentId: payment.id },
        })
        if (linked.count !== 1) {
          throw new Error("Store order was already linked to another payment")
        }
      }
      return { payment, operation, replay: false }
    })
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
      throw error
    }
    const existing = await db.paymentOperation.findFirst({
      where: {
        studioId: input.studioId,
        operationKey: reservation.operationKey,
      },
      select: providerPaymentReplaySelect,
    })
    if (!existing?.payment) throw error
    assertStudioOperationReplayAccount({
      existingStudioId: existing.studioId,
      requestedStudioId: input.studioId,
      existingProviderAccountId: existing.providerAccountId,
      requestedProviderAccountId: reservation.providerAccountId,
      existingOperationKey: existing.operationKey,
      requestedOperationKey: reservation.operationKey,
      allowPinnedProviderAccount: input.allowPinnedAccountReplay,
    })
    assertProviderPaymentReplayMatchesRequest({
      existing,
      requested: {
        ...input,
        locationId: input.locationId ?? input.route.locationId,
      },
      validateRequestedProviderReferences:
        !input.allowPinnedAccountReplay ||
        existing.providerAccountId === reservation.providerAccountId,
    })
    return reservedProviderPaymentReplay(existing)
  }
}

export type ProviderPaymentOperationClaimGuard = (
  tx: Prisma.TransactionClient,
  operation: {
    id: string
    studioId: string
    paymentId: string | null
    providerAccountId: string
    providerBillingAgreementId: string | null
    operationKey: string
    status: PaymentOperationStatus
  }
) => Promise<
  | { claim: true }
  | { claim: false; errorCode: string; errorMessage: string }
>

export async function claimProviderPaymentOperation(input: {
  operationId: string
  workerId: string
  leaseDurationMs?: number
  beforeClaim?: ProviderPaymentOperationClaimGuard
}) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
    )
    const operation = await tx.paymentOperation.findUnique({ where: { id: input.operationId } })
    if (!operation || !canClaimPaymentOperation(operation)) return null
    const claimGuard = input.beforeClaim
      ? await input.beforeClaim(tx, operation)
      : { claim: true as const }
    if (!claimGuard.claim) {
      const completedAt = new Date()
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: {
          status: "CANCELED",
          completedAt,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: claimGuard.errorCode.slice(0, 255),
          lastErrorMessage: claimGuard.errorMessage.slice(0, 500),
        },
      })
      if (operation.paymentId) {
        await tx.payment.updateMany({
          where: {
            id: operation.paymentId,
            status: { in: ["PENDING", "PROCESSING"] },
          },
          data: {
            status: "FAILED",
            failureMessage: claimGuard.errorMessage.slice(0, 500),
          },
        })
      }
      return null
    }
    const lease = createPaymentOperationLease({
      workerId: input.workerId,
      leaseDurationMs: input.leaseDurationMs,
    })
    const attemptNumber = operation.attemptCount + 1
    const updated = await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        status: "IN_PROGRESS",
        attemptCount: attemptNumber,
        ...lease,
        attempts: {
          create: {
            attemptNumber,
            status: "IN_PROGRESS",
            startedAt: lease.lastAttemptAt,
          },
        },
      },
      include: {
        providerAccount: true,
        credentialVersion: true,
        payment: true,
      },
    })
    return updated
  })
}

/**
 * Claim one customer-authorized continuation of a checkout that is waiting for
 * browser action. Normal background claims deliberately reject
 * REQUIRES_ACTION operations; embedded card confirmation and the guarded
 * embedded-to-hosted handoff need a separate, narrow transition so two rapid
 * clicks cannot start two provider writes.
 */
export async function claimProviderPaymentCustomerAction(input: {
  operationId: string
  workerId: string
  leaseDurationMs?: number
}) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
    )
    const operation = await tx.paymentOperation.findUnique({
      where: { id: input.operationId },
    })
    if (
      !operation ||
      operation.status !== "REQUIRES_ACTION" ||
      (operation.leaseExpiresAt && operation.leaseExpiresAt.getTime() > Date.now())
    ) {
      return null
    }
    const lease = createPaymentOperationLease({
      workerId: input.workerId,
      leaseDurationMs: input.leaseDurationMs,
    })
    const attemptNumber = operation.attemptCount + 1
    return tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        status: "IN_PROGRESS",
        attemptCount: attemptNumber,
        ...lease,
        attempts: {
          create: {
            attemptNumber,
            status: "IN_PROGRESS",
            startedAt: lease.lastAttemptAt,
          },
        },
      },
      include: {
        providerAccount: true,
        credentialVersion: true,
        payment: true,
      },
    })
  })
}

export async function recordProviderPaymentOperationOutcome(input: {
  operationId: string
  status: PaymentOperationStatus
  providerResourceId?: string | null
  providerRequestId?: string | null
  providerSessionId?: string | null
  providerTransactionId?: string | null
  providerChargeId?: string | null
  errorCode?: string | null
  errorMessage?: string | null
  responseMetadata?: Prisma.InputJsonValue
  nextRetryAt?: Date | null
}) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
    )
    const operation = await tx.paymentOperation.findUnique({ where: { id: input.operationId } })
    if (!operation) throw new Error("Payment operation not found")
    if (operation.status === "SUCCEEDED" && input.status !== "SUCCEEDED") {
      throw new Error("A succeeded payment operation cannot be regressed")
    }
    const completedAt = ["SUCCEEDED", "TERMINAL_FAILED", "CANCELED"].includes(input.status)
      ? new Date()
      : null
    const updated = await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        status: input.status,
        providerResourceId: input.providerResourceId,
        providerRequestId: input.providerRequestId,
        lastErrorCode: input.errorCode,
        lastErrorMessage: input.errorMessage,
        responseMetadata: input.responseMetadata,
        nextRetryAt: input.nextRetryAt,
        completedAt,
        leaseOwner: null,
        leaseExpiresAt: null,
        attempts: operation.attemptCount > 0
          ? {
              update: {
                where: {
                  operationId_attemptNumber: {
                    operationId: operation.id,
                    attemptNumber: operation.attemptCount,
                  },
                },
                data: {
                  status: input.status,
                  providerRequestId: input.providerRequestId,
                  providerResourceId: input.providerResourceId,
                  completedAt: new Date(),
                  errorCode: input.errorCode,
                  errorMessage: input.errorMessage,
                  responseMetadata: input.responseMetadata,
                },
              },
            }
          : undefined,
      },
    })
    if (operation.paymentId) {
      await tx.payment.update({
        where: { id: operation.paymentId },
        data: {
          status: paymentStatusForOperationStatus(input.status),
          providerSessionId: input.providerSessionId,
          providerTransactionId: input.providerTransactionId,
          providerChargeId: input.providerChargeId,
          failureMessage: input.errorMessage,
          ...(input.providerResourceId?.startsWith("pi_")
            ? { stripePaymentIntentId: input.providerResourceId }
            : {}),
          ...(input.providerSessionId?.startsWith("cs_")
            ? { stripeCheckoutSessionId: input.providerSessionId }
            : {}),
          ...(input.providerChargeId?.startsWith("ch_")
            ? { stripeChargeId: input.providerChargeId }
            : {}),
        },
      })
    }
    return updated
  })
}

export async function loadProviderCheckoutOperation(operationId: string) {
  const operation = await db.paymentOperation.findUnique({
    where: { id: operationId },
    include: {
      providerAccount: {
        select: {
          id: true,
          provider: true,
          externalMerchantAccountId: true,
        },
      },
      payment: {
        select: {
          id: true,
          amount: true,
          amountMinor: true,
          currency: true,
          locationId: true,
          providerCustomerRef: {
            select: { externalCustomerId: true },
          },
          providerSessionId: true,
          providerTransactionId: true,
        },
      },
    },
  })
  if (!operation?.payment) return null
  const amountMinor = operation.amountMinor ?? operation.payment.amountMinor ?? operation.payment.amount
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new Error("Provider checkout has an invalid minor-unit amount")
  }
  return {
    operationId: operation.id,
    operationType: operation.type,
    paymentId: operation.payment.id,
    studioId: operation.studioId,
    locationId: operation.payment.locationId,
    credentialVersionId: operation.credentialVersionId,
    amountMinor,
    currency: operation.currency || operation.payment.currency,
    status: operation.status,
    provider: operation.providerAccount.provider,
    providerAccountId: operation.providerAccount.id,
    accountScopeId: operation.providerAccount.externalMerchantAccountId,
    providerCustomerId:
      operation.payment.providerCustomerRef?.externalCustomerId || null,
    providerResourceId: operation.providerResourceId,
    providerSessionId: operation.payment.providerSessionId,
    providerTransactionId: operation.payment.providerTransactionId,
    requestMetadata: operation.requestMetadata,
    responseMetadata: operation.responseMetadata,
  }
}

export function providerCheckoutAbandonmentDecision(input: {
  operationType: string
  operationStatus: string
  paymentId: string | null
}) {
  if (input.operationType !== "CREATE_PAYMENT" || !input.paymentId) {
    return "NOT_A_CHECKOUT" as const
  }
  return input.operationStatus === "REQUIRES_ACTION"
    ? ("ABANDON" as const)
    : ("PRESERVE" as const)
}

/**
 * Stops only a checkout that is still waiting for the customer's browser.
 * A provider-confirmed or ambiguous payment is never canceled here. The
 * provider references and presentation metadata stay in the audit trail so a
 * later signed webhook can still prove that money moved after the browser left.
 */
export async function abandonProviderCheckoutOperation(input: {
  operationId: string
  errorCode?: "CLIENT_ABANDONED_CHECKOUT" | "CHECKOUT_EXPIRED"
  now?: Date
}) {
  const now = input.now || new Date()
  const errorCode = input.errorCode || "CLIENT_ABANDONED_CHECKOUT"
  const errorMessage =
    errorCode === "CHECKOUT_EXPIRED"
      ? "The secure checkout expired before payment was confirmed."
      : "The customer left the secure checkout before payment was confirmed."

  // Loaded before the transaction so the row lock below is never held while a module loads.
  const { releaseSpecialOfferHoldsForAbandonedPayment } = await import("@/lib/special-offers")
  const result = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
    )
    const operation = await tx.paymentOperation.findUnique({
      where: { id: input.operationId },
      select: {
        id: true,
        type: true,
        status: true,
        paymentId: true,
        lastErrorCode: true,
        responseMetadata: true,
      },
    })
    if (!operation) {
      return { found: false, changed: false }
    }
    const decision = providerCheckoutAbandonmentDecision({
      operationType: operation.type,
      operationStatus: operation.status,
      paymentId: operation.paymentId,
    })
    if (decision === "NOT_A_CHECKOUT") {
      return { found: false, changed: false }
    }
    const paymentId = operation.paymentId
    if (!paymentId) return { found: false, changed: false }
    if (decision === "PRESERVE") {
      const arrangementStatus =
        membershipArrangementStatusAfterCheckoutAbandonment({
          operationStatus: operation.status,
          lastErrorCode: operation.lastErrorCode,
          paymentId,
        })
      if (arrangementStatus) {
        await tx.membershipArrangement.updateMany({
          where: { paymentId, status: "PROCESSING" },
          data: {
            status: arrangementStatus,
            cancelledAt: arrangementStatus === "CANCELLED" ? now : null,
          },
        })
      }
      return { found: true, changed: false }
    }
    const currentMetadata =
      operation.responseMetadata &&
      typeof operation.responseMetadata === "object" &&
      !Array.isArray(operation.responseMetadata)
        ? (operation.responseMetadata as Prisma.JsonObject)
        : {}
    const responseMetadata = {
      ...currentMetadata,
      clientAbandonment: {
        version: 1,
        reason: errorCode,
        abandonedAt: now.toISOString(),
      },
    } as Prisma.InputJsonObject
    const updated = await tx.paymentOperation.updateMany({
      where: { id: operation.id, status: "REQUIRES_ACTION" },
      data: {
        status: "CANCELED",
        completedAt: now,
        nextRetryAt: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastErrorCode: errorCode,
        lastErrorMessage: errorMessage,
        responseMetadata,
      },
    })
    if (updated.count !== 1) return { found: true, changed: false }
    await tx.paymentOperationAttempt.updateMany({
      where: {
        operationId: operation.id,
        status: "REQUIRES_ACTION",
      },
      data: {
        status: "CANCELED",
        completedAt: now,
        errorCode,
        errorMessage,
        responseMetadata,
      },
    })
    await tx.payment.updateMany({
      where: {
        id: paymentId,
        status: { in: ["PENDING", "PROCESSING"] },
      },
      data: {
        status: "FAILED",
        failureMessage: errorMessage,
      },
    })
    // This checkout can no longer be paid, so a discount code or special offer
    // held for it goes back to the customer now instead of when the hold runs out.
    await tx.promotionRedemption.updateMany({
      where: { paymentId, status: "RESERVED" },
      data: { status: "RELEASED", releasedAt: now },
    })
    await releaseSpecialOfferHoldsForAbandonedPayment(tx, paymentId, now)
    const arrangementStatus = membershipArrangementStatusAfterCheckoutAbandonment({
      operationStatus: "CANCELED",
      lastErrorCode: errorCode,
      paymentId,
    })
    if (arrangementStatus) {
      await tx.membershipArrangement.updateMany({
        where: { paymentId, status: "PROCESSING" },
        data: {
          status: arrangementStatus,
          cancelledAt: arrangementStatus === "CANCELLED" ? now : null,
        },
      })
    }
    return { found: true, changed: true }
  })

  return {
    ...result,
    state: result.found
      ? await loadProviderCheckoutOperation(input.operationId)
      : null,
  }
}

export async function expireStaleProviderCheckoutOperations(input?: {
  limit?: number
  olderThan?: Date
  now?: Date
}) {
  const now = input?.now || new Date()
  const olderThan =
    input?.olderThan || new Date(now.getTime() - 60 * 60 * 1000)
  const limit = Math.min(250, Math.max(1, input?.limit || 50))
  const candidates = await db.paymentOperation.findMany({
    where: {
      type: "CREATE_PAYMENT",
      status: "REQUIRES_ACTION",
      updatedAt: { lte: olderThan },
      paymentId: { not: null },
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit,
    select: { id: true },
  })
  let expired = 0
  for (const candidate of candidates) {
    const result = await abandonProviderCheckoutOperation({
      operationId: candidate.id,
      errorCode: "CHECKOUT_EXPIRED",
      now,
    })
    if (result.changed) expired += 1
  }
  return { scanned: candidates.length, expired, olderThan }
}
