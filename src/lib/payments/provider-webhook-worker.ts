import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  releaseUnpaidFutureMembershipReservationBookings,
  scheduleCancelledReservationJobs,
} from "@/lib/client-booking-plans"
import { recordProviderPaymentOperationOutcome } from "./payment-operation-service"
import { getPaymentProviderExecutionResolver } from "./provider-platform-runtime"
import {
  canClaimProviderWebhookEvent,
  providerWebhookRetryDelayMs,
} from "./provider-webhook-inbox"
import {
  type PaymentProviderName,
  type ProviderPaymentResult,
  type ProviderWebhookEvent,
} from "./provider-types"
import {
  providerPaymentMethodLifecycle,
  providerSubscriptionOperationConfirmed,
  providerSubscriptionLifecycle,
  type ProviderSubscriptionOperationAction,
} from "./provider-lifecycle-webhooks"
import { settleTerminalProviderCheckout } from "./provider-checkout-fulfillment"
import {
  providerPaymentResultHasExactReference,
  providerPaymentResultIdentityMatches,
  type ProviderReconciliationCandidate,
} from "./provider-reconciliation-matching"
import { providerWebhookPaymentReferenceAliases } from "./provider-payment-reference"
import {
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
  providerOperationNeedsDurableTerminalSettlement,
  providerSettlementRetryAt,
  settleTerminalProviderCheckoutDurably,
} from "./provider-settlement-retry"
import { providerPaymentMethodAuthorityLockKey } from "./provider-payment-method-authority-lock"
import { getPaymentProviderAccountService } from "./provider-account-runtime"
import { completeApprovedProviderCheckout } from "./provider-adapter"
import {
  dedupeRenewalAuthorityLossReservationTargets,
  renewalAuthorityLossReservationTarget,
  RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES,
  type RenewalAuthorityLossReservationTarget,
} from "./provider-renewal-authority-loss"
import { finalizeProviderBookingCancellationRefund } from "./provider-booking-refund-finalization"
import {
  customerSavedMethodConsentFromCheckoutRequest,
  verifyAndPersistCustomerSavedMethod,
} from "./provider-booking-finalization"
import {
  normalizeProviderDisputeWebhookEvent,
  planProviderDisputeUpsert,
  ProviderDisputeLedgerError,
  selectStableProviderDisputePaymentId,
  type NormalizedProviderDisputeEvent,
} from "./provider-dispute-ledger"

const MAX_WEBHOOK_ATTEMPTS = 8

type CurrentWebhookPayload = {
  resourceType:
    | "PAYMENT"
    | "REFUND"
    | "SUBSCRIPTION"
    | "PAYMENT_METHOD"
    | "ACCOUNT"
    | "DISPUTE"
    | "PAYOUT"
    | "UNKNOWN"
  resourceId: string | null
  normalizedStatus: string | null
}

function currentPayload(value: unknown): CurrentWebhookPayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const current = (value as Record<string, unknown>)._current
  if (!current || typeof current !== "object" || Array.isArray(current)) return null
  const record = current as Record<string, unknown>
  if (
    record.version !== 1 ||
    typeof record.resourceType !== "string" ||
    (record.resourceId !== null && typeof record.resourceId !== "string") ||
    (record.normalizedStatus !== null && typeof record.normalizedStatus !== "string")
  ) {
    return null
  }
  return record as unknown as CurrentWebhookPayload
}

function objectRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function paypalCreatedVaultReference(value: unknown) {
  const payload = objectRecord(value)
  const created = objectRecord(payload?.paypalVaultCreated)
  const providerCustomerId = created?.providerCustomerId
  const merchantCustomerId = created?.merchantCustomerId
  const providerPaymentMethodId = created?.providerPaymentMethodId
  if (
    typeof providerCustomerId !== "string" ||
    !providerCustomerId.trim() ||
    (merchantCustomerId !== null &&
      merchantCustomerId !== undefined &&
      (typeof merchantCustomerId !== "string" || !merchantCustomerId.trim())) ||
    typeof providerPaymentMethodId !== "string" ||
    !providerPaymentMethodId.startsWith("card:")
  ) {
    return null
  }
  return {
    providerCustomerId: providerCustomerId.trim(),
    merchantCustomerId:
      typeof merchantCustomerId === "string" ? merchantCustomerId.trim() : null,
    providerPaymentMethodId,
  }
}

function payloadPaymentId(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const payload = value as Record<string, unknown>
  if (typeof payload.paymentId === "string") return payload.paymentId
  const metadata = payload.metadata
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    const id = (metadata as Record<string, unknown>).paymentId
    return typeof id === "string" ? id : null
  }
  return null
}

function payloadSubscriptionId(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const payload = value as Record<string, unknown>
  if (typeof payload.subscriptionId === "string") return payload.subscriptionId
  const metadata = payload.metadata
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    const id = (metadata as Record<string, unknown>).subscriptionId
    return typeof id === "string" ? id : null
  }
  return null
}

const DISPUTE_PAYMENT_SELECT = {
  id: true,
  studioId: true,
  providerAccountId: true,
  providerSessionId: true,
  providerTransactionId: true,
  providerChargeId: true,
  paymentOperations: {
    where: {
      type: {
        in: ["CREATE_PAYMENT", "CONFIRM_PAYMENT", "CHARGE_SAVED_METHOD"],
      },
    },
    select: { providerAccountId: true, providerResourceId: true },
  },
} satisfies Prisma.PaymentSelect

type DisputePayment = Prisma.PaymentGetPayload<{
  select: typeof DISPUTE_PAYMENT_SELECT
}>

function disputePaymentReferences(payment: DisputePayment) {
  return Object.freeze(
    [
      payment.providerTransactionId,
      payment.providerChargeId,
      payment.providerSessionId,
      ...payment.paymentOperations
        .filter(
          (operation) =>
            operation.providerAccountId === payment.providerAccountId
        )
        .map((operation) => operation.providerResourceId),
    ].filter((value, index, values): value is string =>
      Boolean(value) && values.indexOf(value) === index
    )
  )
}

function reconstructedDisputeWebhookEvent(
  event: NonNullable<Awaited<ReturnType<typeof claimWebhookEvent>>>,
  current: CurrentWebhookPayload
): ProviderWebhookEvent {
  if (
    !event.payload ||
    typeof event.payload !== "object" ||
    Array.isArray(event.payload)
  ) {
    throw new Error("DISPUTE_NORMALIZED_PAYLOAD_INVALID")
  }
  return {
    provider: event.providerAccount.provider as PaymentProviderName,
    accountScopeId: event.providerAccount.externalMerchantAccountId,
    providerEventId: event.providerEventId,
    eventType: event.eventType,
    providerCreatedAt: event.providerCreatedAt,
    resourceType: "DISPUTE",
    resourceId: current.resourceId,
    normalizedStatus: current.normalizedStatus,
    payload: event.payload as Record<string, unknown>,
  }
}

function assertDisputePaymentIdentity(input: {
  payment: DisputePayment
  event: NormalizedProviderDisputeEvent
}) {
  const references = disputePaymentReferences(input.payment)
  const localMatches =
    input.event.localPaymentIdHint === null ||
    input.event.localPaymentIdHint === input.payment.id
  const providerMatches =
    input.event.providerPaymentIdHint === null ||
    references.includes(input.event.providerPaymentIdHint)
  if (!localMatches || !providerMatches) {
    throw new Error("DISPUTE_PAYMENT_IDENTITY_MISMATCH")
  }
  if (
    input.event.localPaymentIdHint === null &&
    input.event.providerPaymentIdHint === null
  ) {
    throw new Error("DISPUTE_PAYMENT_IDENTITY_MISSING")
  }
  if (references.length === 0) {
    throw new Error("DISPUTE_PAYMENT_IDENTITY_MISSING")
  }
  return references
}

async function resolveDisputePayment(
  event: NonNullable<Awaited<ReturnType<typeof claimWebhookEvent>>>,
  normalized: NormalizedProviderDisputeEvent
) {
  if (!normalized.localPaymentIdHint && !normalized.providerPaymentIdHint) {
    throw new Error("DISPUTE_PAYMENT_IDENTITY_MISSING")
  }
  const localPayment = normalized.localPaymentIdHint
    ? await db.payment.findFirst({
        where: {
          id: normalized.localPaymentIdHint,
          studioId: event.providerAccount.studioId,
          providerAccountId: event.providerAccount.id,
        },
        select: DISPUTE_PAYMENT_SELECT,
      })
    : null
  const providerPayments = normalized.providerPaymentIdHint
    ? await db.payment.findMany({
        where: {
          studioId: event.providerAccount.studioId,
          providerAccountId: event.providerAccount.id,
          OR: [
            { providerSessionId: normalized.providerPaymentIdHint },
            { providerTransactionId: normalized.providerPaymentIdHint },
            { providerChargeId: normalized.providerPaymentIdHint },
            {
              paymentOperations: {
                some: {
                  providerAccountId: event.providerAccount.id,
                  providerResourceId: normalized.providerPaymentIdHint,
                  type: {
                    in: [
                      "CREATE_PAYMENT",
                      "CONFIRM_PAYMENT",
                      "CHARGE_SAVED_METHOD",
                    ],
                  },
                },
              },
            },
          ],
        },
        select: DISPUTE_PAYMENT_SELECT,
        take: 2,
      })
    : []
  if (providerPayments.length > 1) {
    throw new Error("DISPUTE_PAYMENT_IDENTITY_AMBIGUOUS")
  }
  if (normalized.localPaymentIdHint && !localPayment) {
    throw new Error("DISPUTE_PAYMENT_IDENTITY_MISSING")
  }
  if (normalized.providerPaymentIdHint && providerPayments.length !== 1) {
    throw new Error("DISPUTE_PAYMENT_IDENTITY_MISSING")
  }
  const candidates = [localPayment, providerPayments[0] || null].filter(
    (payment): payment is DisputePayment => Boolean(payment)
  )
  const candidateIds = new Set(candidates.map((payment) => payment.id))
  if (candidateIds.size > 1) {
    throw new Error("DISPUTE_PAYMENT_IDENTITY_MISMATCH")
  }
  const payment = candidates[0]
  if (!payment) throw new Error("DISPUTE_PAYMENT_IDENTITY_MISSING")
  assertDisputePaymentIdentity({ payment, event: normalized })
  return payment
}

function subscriptionOperationAction(operation: {
  type: string
  requestMetadata: unknown
}): ProviderSubscriptionOperationAction | null {
  if (operation.type === "CREATE_SUBSCRIPTION") return "CREATE"
  if (operation.type === "CANCEL_SUBSCRIPTION") return "CANCEL"
  if (
    operation.type === "RECONCILE" &&
    operation.requestMetadata &&
    typeof operation.requestMetadata === "object" &&
    !Array.isArray(operation.requestMetadata) &&
    (operation.requestMetadata as Record<string, unknown>).action === "RESUME"
  ) {
    return "RESUME"
  }
  return null
}

function paymentOperationStatus(result: ProviderPaymentResult) {
  switch (result.status) {
    case "SUCCEEDED":
      return "SUCCEEDED" as const
    case "FAILED":
      return "TERMINAL_FAILED" as const
    case "CANCELED":
      return "CANCELED" as const
    case "REQUIRES_ACTION":
      return "REQUIRES_ACTION" as const
    case "PROCESSING":
      return "IN_PROGRESS" as const
  }
}

async function settlePaymentWebhookOperationDurably(operation: {
  id: string
  type: string
  status: string
  requestMetadata: unknown
}) {
  if (
    operation.status === "SUCCEEDED" ||
    operation.status === "TERMINAL_FAILED" ||
    operation.status === "CANCELED"
  ) {
    await settleTerminalProviderCheckoutDurably({ operation })
    return
  }
  if (operation.status === "REQUIRES_ACTION") {
    // Action-required recurring charges are not terminal provider outcomes,
    // but their exact local plan still needs to stop before another charge.
    await settleTerminalProviderCheckout(operation)
  }
}

async function claimWebhookEvent(eventId: string, workerId: string) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderWebhookEvent" WHERE id = ${eventId} FOR UPDATE`
    )
    const event = await tx.providerWebhookEvent.findUnique({
      where: { id: eventId },
      include: {
        providerAccount: {
          select: {
            id: true,
            studioId: true,
            provider: true,
            externalMerchantAccountId: true,
          },
        },
      },
    })
    if (!event || !canClaimProviderWebhookEvent(event)) return null
    const now = new Date()
    return tx.providerWebhookEvent.update({
      where: { id: event.id },
      data: {
        status: "PROCESSING",
        attemptCount: { increment: 1 },
        leaseOwner: workerId,
        leaseExpiresAt: new Date(now.getTime() + 30_000),
        lastErrorCode: null,
        lastErrorMessage: null,
      },
      include: {
        providerAccount: {
          select: {
            id: true,
            studioId: true,
            provider: true,
            externalMerchantAccountId: true,
          },
        },
      },
    })
  })
}

async function finishWebhookEvent(input: {
  eventId: string
  workerId: string
  status: "PROCESSED" | "IGNORED" | "RETRYABLE_FAILED" | "DEAD_LETTER"
  errorCode?: string | null
  errorMessage?: string | null
  nextAttemptAt?: Date | null
}) {
  await db.providerWebhookEvent.updateMany({
    where: {
      id: input.eventId,
      status: "PROCESSING",
      leaseOwner: input.workerId,
    },
    data: {
      status: input.status,
      processedAt:
        input.status === "PROCESSED" ||
        input.status === "IGNORED" ||
        input.status === "DEAD_LETTER"
          ? new Date()
          : null,
      nextAttemptAt: input.nextAttemptAt || null,
      leaseOwner: null,
      leaseExpiresAt: null,
      lastErrorCode: input.errorCode || null,
      lastErrorMessage: input.errorMessage || null,
    },
  })
}

async function processPaymentWebhook(
  event: NonNullable<Awaited<ReturnType<typeof claimWebhookEvent>>>,
  current: CurrentWebhookPayload
) {
  if (!current.resourceId) return "IGNORED" as const
  const hintedPaymentId = payloadPaymentId(event.payload)
  const providerReferenceAliases = providerWebhookPaymentReferenceAliases(
    event.providerAccount.provider,
    event.payload
  )
  const signedProviderReferences = [
    current.resourceId,
    ...providerReferenceAliases,
  ]
  const paymentSelect = {
    id: true,
    amount: true,
    amountMinor: true,
    currency: true,
    status: true,
    locationId: true,
    providerSessionId: true,
    providerTransactionId: true,
    providerChargeId: true,
  } satisfies Prisma.PaymentSelect
  const resourcePayments = await db.payment.findMany({
    where: {
      providerAccountId: event.providerAccount.id,
      OR: [
        { providerSessionId: { in: signedProviderReferences } },
        { providerTransactionId: { in: signedProviderReferences } },
        { providerChargeId: { in: signedProviderReferences } },
        {
          paymentOperations: {
            some: {
              providerAccountId: event.providerAccount.id,
              providerResourceId: { in: signedProviderReferences },
              type: {
                in: [
                  "CREATE_PAYMENT",
                  "CONFIRM_PAYMENT",
                  "CHARGE_SAVED_METHOD",
                ],
              },
            },
          },
        },
      ],
    },
    select: paymentSelect,
    take: 2,
  })
  if (resourcePayments.length > 1) {
    throw new Error("PAYMENT_IDENTITY_MISMATCH")
  }
  const resourcePayment = resourcePayments[0] || null
  if (
    resourcePayment &&
    hintedPaymentId &&
    resourcePayment.id !== hintedPaymentId
  ) {
    throw new Error("PAYMENT_IDENTITY_MISMATCH")
  }
  const payment =
    resourcePayment ||
    (hintedPaymentId
      ? await db.payment.findFirst({
          where: {
            id: hintedPaymentId,
            providerAccountId: event.providerAccount.id,
          },
          select: paymentSelect,
        })
      : null)
  if (!payment) return "IGNORED" as const
  const operation = await db.paymentOperation.findFirst({
    where: {
      paymentId: payment.id,
      providerAccountId: event.providerAccount.id,
      type: { in: ["CREATE_PAYMENT", "CONFIRM_PAYMENT", "CHARGE_SAVED_METHOD"] },
    },
    orderBy: { createdAt: "desc" },
  })
  if (!operation) {
    throw new Error("PAYMENT_OPERATION_MISSING")
  }
  const signedResourceMatchesPinnedPayment = new Set(
    [
      payment.providerSessionId,
      payment.providerTransactionId,
      payment.providerChargeId,
      operation.providerResourceId,
    ].filter((value): value is string => Boolean(value))
  ).has(current.resourceId)
  if (
    operation.status === "SUCCEEDED" &&
    signedResourceMatchesPinnedPayment &&
    (payment.status === "REFUNDED" || payment.status === "PARTIALLY_REFUNDED")
  ) {
    // Refund webhooks own refund and entitlement reversal. A later provider
    // payment update must not replay the original successful settlement and
    // attempt to recreate credits that were just revoked.
    return "PROCESSED" as const
  }
  if (
    operation.status === "SUCCEEDED" &&
    signedResourceMatchesPinnedPayment
  ) {
    await settlePaymentWebhookOperationDurably(operation)
    return "PROCESSED" as const
  }
  const execution = await getPaymentProviderExecutionResolver().resolve({
    providerAccountId: event.providerAccount.id,
    credentialVersionId: operation.credentialVersionId,
    expectedStudioId: event.providerAccount.studioId,
    locationId: payment.locationId,
    purpose: "WEBHOOK",
    requiredCapability: "PAYMENTS",
  })
  if (!execution.adapter.retrievePayment) {
    throw new Error("PAYMENT_RETRIEVAL_UNAVAILABLE")
  }
  // Retrieve the exact resource named by the signed webhook. Hosted-session
  // ids are not interchangeable with payment ids for every provider.
  const retrievalId = current.resourceId
  let result = await execution.adapter.retrievePayment(
    execution.context,
    retrievalId
  )
  const expectedAmount = operation.amountMinor ?? payment.amountMinor ?? payment.amount
  if (!Number.isSafeInteger(expectedAmount) || expectedAmount < 0) {
    throw new Error("PAYMENT_IDENTITY_MISMATCH")
  }
  const candidate: ProviderReconciliationCandidate = {
    operationId: operation.id,
    paymentId: payment.id,
    provider: event.providerAccount.provider,
    accountScopeId: event.providerAccount.externalMerchantAccountId,
    amountMinor: expectedAmount,
    currency: operation.currency || payment.currency,
    idempotencyKey: operation.idempotencyKey,
    providerResourceId: operation.providerResourceId,
    providerSessionId: payment.providerSessionId,
    providerTransactionId: payment.providerTransactionId,
    providerChargeId: payment.providerChargeId,
  }
  if (
    !providerPaymentResultIdentityMatches(candidate, result) ||
    (!signedResourceMatchesPinnedPayment &&
      !providerPaymentResultHasExactReference(candidate, result))
  ) {
    throw new Error("PAYMENT_IDENTITY_MISMATCH")
  }
  const locallyTerminalBeforeCanonicalRead =
    operation.status === "TERMINAL_FAILED" || operation.status === "CANCELED"
  if (
    operation.status === "SUCCEEDED" ||
    (locallyTerminalBeforeCanonicalRead && result.status !== "SUCCEEDED")
  ) {
    await settlePaymentWebhookOperationDurably(operation)
    return "PROCESSED" as const
  }
  // Never capture or otherwise advance a payment after the customer abandoned
  // it locally. We only accept an already-canonical SUCCEEDED result, which
  // covers the narrow race where the provider took money just before Cancel.
  if (!locallyTerminalBeforeCanonicalRead) {
    result = await completeApprovedProviderCheckout({
      adapter: execution.adapter,
      context: execution.context,
      providerPaymentId: retrievalId,
      idempotencyKey: operation.id,
      result,
    })
  }
  // Completion is a provider write. Re-check the returned canonical identity
  // before recording any outcome, even though the approved order was already
  // matched above. Only adapters with an explicit idempotent recovery contract
  // can perform this background completion.
  if (
    !providerPaymentResultIdentityMatches(candidate, result) ||
    (!signedResourceMatchesPinnedPayment &&
      !providerPaymentResultHasExactReference(candidate, result))
  ) {
    throw new Error("PAYMENT_IDENTITY_MISMATCH")
  }
  const currentMetadata =
    operation.responseMetadata &&
    typeof operation.responseMetadata === "object" &&
    !Array.isArray(operation.responseMetadata)
      ? operation.responseMetadata
      : {}
  const outcomeStatus = paymentOperationStatus(result)
  const outcomeNow = new Date()
  const needsDurableCheckoutSettlement =
    providerOperationNeedsDurableTerminalSettlement({
      type: operation.type,
      status: outcomeStatus,
    })
  await recordProviderPaymentOperationOutcome({
    operationId: operation.id,
    status: outcomeStatus,
    providerResourceId: result.providerPaymentId,
    providerTransactionId: result.providerPaymentId,
    providerChargeId: result.providerChargeId || null,
    errorCode: needsDurableCheckoutSettlement
      ? PROVIDER_SETTLEMENT_RETRY_REQUIRED
      : result.failureCode || null,
    errorMessage: needsDurableCheckoutSettlement
      ? result.failureMessage ||
        "The provider outcome is terminal and local entitlement or order settlement is pending."
      : result.failureMessage || null,
    nextRetryAt: needsDurableCheckoutSettlement
      ? providerSettlementRetryAt(outcomeNow)
      : null,
    responseMetadata: {
      ...currentMetadata,
      providerStatus: result.status,
      providerFailureCode: result.failureCode || null,
      providerFailureMessage: result.failureMessage || null,
      receiptUrl: result.receiptUrl || null,
      customerId: result.customerId || null,
      paymentMethodId: result.paymentMethodId || null,
      mandateId: result.mandateId || null,
      webhookEventId: event.providerEventId,
    },
  })
  if (["SUCCEEDED", "FAILED", "CANCELED"].includes(result.status)) {
    const terminal = await db.paymentOperation.findUnique({
      where: { id: operation.id },
      select: {
        id: true,
        type: true,
        status: true,
        requestMetadata: true,
      },
    })
    if (!terminal) throw new Error("PAYMENT_OPERATION_MISSING")
    await settlePaymentWebhookOperationDurably(terminal)
  }
  return "PROCESSED" as const
}

async function processRefundWebhook(
  event: NonNullable<Awaited<ReturnType<typeof claimWebhookEvent>>>,
  current: CurrentWebhookPayload
) {
  if (!current.resourceId) throw new Error("REFUND_WEBHOOK_RESOURCE_MISSING")
  if (!current.normalizedStatus) throw new Error("REFUND_WEBHOOK_STATUS_MISSING")
  const { reconcileProviderNeutralRefundEvent } = await import(
    "@/lib/payment-refund-service"
  )
  const reconciled = await reconcileProviderNeutralRefundEvent({
    provider: event.providerAccount.provider,
    providerAccountId: event.providerAccount.id,
    providerRefundId: current.resourceId,
    eventId: event.providerEventId,
    eventCreatedAt: event.providerCreatedAt || event.receivedAt,
    normalizedStatus: current.normalizedStatus,
    payload: event.payload,
  })
  if (reconciled.attempt.status === "SUCCEEDED") {
    const finalization = await finalizeProviderBookingCancellationRefund({
      paymentRefundId: reconciled.attempt.id,
    })
    if (finalization.kind === "RETRY_SCHEDULED") {
      throw new Error("BOOKING_CANCELLATION_FINALIZATION_PENDING")
    }
  }
  return "PROCESSED" as const
}

async function processDisputeWebhook(
  event: NonNullable<Awaited<ReturnType<typeof claimWebhookEvent>>>,
  current: CurrentWebhookPayload
) {
  let normalized: NormalizedProviderDisputeEvent
  try {
    normalized = normalizeProviderDisputeWebhookEvent(
      reconstructedDisputeWebhookEvent(event, current)
    )
  } catch (error) {
    if (error instanceof ProviderDisputeLedgerError) {
      throw new Error("DISPUTE_NORMALIZATION_FAILED")
    }
    throw error
  }
  const resolvedPayment = await resolveDisputePayment(event, normalized)

  await db.$transaction(async (tx) => {
    const lockedAccount = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`
        SELECT id
        FROM "PaymentProviderAccount"
        WHERE id = ${event.providerAccount.id}
          AND "studioId" = ${event.providerAccount.studioId}
        FOR UPDATE
      `
    )
    if (lockedAccount.length !== 1) {
      throw new Error("DISPUTE_ACCOUNT_IDENTITY_MISMATCH")
    }
    const lockedPayment = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`
        SELECT id
        FROM "Payment"
        WHERE id = ${resolvedPayment.id}
          AND "studioId" = ${event.providerAccount.studioId}
          AND "providerAccountId" = ${event.providerAccount.id}
        FOR UPDATE
      `
    )
    if (lockedPayment.length !== 1) {
      throw new Error("DISPUTE_PAYMENT_IDENTITY_MISMATCH")
    }
    const payment = await tx.payment.findFirst({
      where: {
        id: resolvedPayment.id,
        studioId: event.providerAccount.studioId,
        providerAccountId: event.providerAccount.id,
      },
      select: DISPUTE_PAYMENT_SELECT,
    })
    if (!payment) throw new Error("DISPUTE_PAYMENT_IDENTITY_MISMATCH")
    const providerPaymentReferences = assertDisputePaymentIdentity({
      payment,
      event: normalized,
    })
    const preferredProviderPaymentId =
      payment.providerTransactionId ||
      payment.providerChargeId ||
      payment.providerSessionId ||
      providerPaymentReferences[0]
    if (!preferredProviderPaymentId) {
      throw new Error("DISPUTE_PAYMENT_IDENTITY_MISSING")
    }

    const identity = {
      providerAccountId_providerDisputeId: {
        providerAccountId: event.providerAccount.id,
        providerDisputeId: normalized.providerDisputeId,
      },
    }
    const existingId = await tx.paymentDispute.findUnique({
      where: identity,
      select: { id: true },
    })
    if (existingId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentDispute" WHERE id = ${existingId.id} FOR UPDATE`
      )
    }
    const existing = await tx.paymentDispute.findUnique({
      where: identity,
      select: {
        studioId: true,
        providerAccountId: true,
        paymentId: true,
        providerDisputeId: true,
        providerPaymentId: true,
        status: true,
        amountMinor: true,
        currency: true,
        reason: true,
        evidenceDueAt: true,
        openedAt: true,
        closedAt: true,
        lastProviderEventId: true,
        lastProviderEventCreatedAt: true,
        metadata: true,
      },
    })
    let plan
    try {
      const providerPaymentId = selectStableProviderDisputePaymentId({
        providerPaymentReferences,
        preferredProviderPaymentId,
        existingProviderPaymentId: existing?.providerPaymentId,
      })
      plan = planProviderDisputeUpsert({
        scope: {
          studioId: event.providerAccount.studioId,
          providerAccountId: event.providerAccount.id,
          paymentId: payment.id,
          provider: event.providerAccount.provider as PaymentProviderName,
          accountScopeId: event.providerAccount.externalMerchantAccountId,
          providerPaymentId,
          providerPaymentReferences,
        },
        event: normalized,
        existing,
        observedAt: event.receivedAt,
      })
    } catch (error) {
      if (error instanceof ProviderDisputeLedgerError) {
        throw new Error("DISPUTE_PAYMENT_IDENTITY_MISMATCH")
      }
      throw error
    }
    if (plan.kind === "IGNORE_DUPLICATE" || plan.kind === "IGNORE_STALE") {
      return
    }
    if (plan.kind === "CREATE") {
      await tx.paymentDispute.create({
        data: {
          ...plan.create,
          metadata: plan.create.metadata as Prisma.InputJsonObject,
        },
      })
      return
    }
    await tx.paymentDispute.update({
      where: identity,
      data: {
        ...plan.update,
        metadata: plan.update.metadata as Prisma.InputJsonObject,
      },
    })
  })
  // Disputes never mutate a booking, credit, membership, subscription, order,
  // payment status, or any other entitlement. They are a liability ledger only.
  return "PROCESSED" as const
}

async function processSubscriptionWebhook(
  event: NonNullable<Awaited<ReturnType<typeof claimWebhookEvent>>>,
  current: CurrentWebhookPayload
) {
  const externalSubscriptionId =
    payloadSubscriptionId(event.payload) || current.resourceId
  if (!externalSubscriptionId) {
    throw new Error("SUBSCRIPTION_WEBHOOK_RESOURCE_MISSING")
  }
  const agreement = await db.providerBillingAgreement.findFirst({
    where: {
      providerAccountId: event.providerAccount.id,
      externalSubscriptionId,
    },
  })
  if (!agreement) throw new Error("SUBSCRIPTION_LEDGER_ENTRY_MISSING")
  if (agreement.billingMode !== "PROVIDER_MANAGED") {
    throw new Error("SUBSCRIPTION_BILLING_MODE_MISMATCH")
  }
  const execution = await getPaymentProviderExecutionResolver().resolve({
    providerAccountId: event.providerAccount.id,
    expectedStudioId: event.providerAccount.studioId,
    locationId: null,
    purpose: "WEBHOOK",
    requiredCapability: "PROVIDER_SUBSCRIPTIONS",
  })
  if (!execution.adapter.retrieveSubscription) {
    throw new Error("SUBSCRIPTION_RETRIEVAL_UNAVAILABLE")
  }
  const result = await execution.adapter.retrieveSubscription(
    execution.context,
    externalSubscriptionId
  )
  if (result.providerSubscriptionId !== externalSubscriptionId) {
    throw new Error("SUBSCRIPTION_IDENTITY_MISMATCH")
  }
  const lifecycle = providerSubscriptionLifecycle(result.status)
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE id = ${agreement.id} FOR UPDATE`
    )
    const currentAgreement = await tx.providerBillingAgreement.findUnique({
      where: { id: agreement.id },
    })
    if (!currentAgreement) throw new Error("SUBSCRIPTION_LEDGER_ENTRY_MISSING")
    if (
      currentAgreement.status === "CANCELED" &&
      lifecycle.agreementStatus !== "CANCELED"
    ) {
      throw new Error("SUBSCRIPTION_TERMINAL_STATE_CONFLICT")
    }
    if (
      currentAgreement.currentPeriodEnd &&
      result.currentPeriodEnd &&
      result.currentPeriodEnd < currentAgreement.currentPeriodEnd
    ) {
      return
    }
    const existingMetadata =
      currentAgreement.metadata &&
      typeof currentAgreement.metadata === "object" &&
      !Array.isArray(currentAgreement.metadata)
        ? currentAgreement.metadata
        : {}
    const now = new Date()
    await tx.providerBillingAgreement.update({
      where: { id: currentAgreement.id },
      data: {
        status: lifecycle.agreementStatus,
        currentPeriodStart: result.currentPeriodStart,
        currentPeriodEnd: result.currentPeriodEnd,
        cancelAtPeriodEnd: result.cancelAtPeriodEnd,
        canceledAt:
          lifecycle.agreementStatus === "CANCELED" ||
          result.cancelAtPeriodEnd
            ? currentAgreement.canceledAt || now
            : null,
        metadata: {
          ...existingMetadata,
          lastProviderWebhook: {
            eventId: event.providerEventId,
            eventType: event.eventType,
            providerCreatedAt: event.providerCreatedAt?.toISOString() || null,
            normalizedStatus: current.normalizedStatus,
            reconciledStatus: result.status,
          },
        },
      },
    })
    if (currentAgreement.clientBookingPlanId) {
      await tx.clientBookingPlan.updateMany({
        where: {
          id: currentAgreement.clientBookingPlanId,
          studioId: event.providerAccount.studioId,
        },
        data: {
          status:
            result.status === "ACTIVE" && result.cancelAtPeriodEnd
              ? "ending"
              : lifecycle.bookingPlanStatus,
          currentIntervalStart: result.currentPeriodStart || undefined,
          currentIntervalEnd: result.currentPeriodEnd || undefined,
          nextChargeAt: result.currentPeriodEnd || undefined,
          billingFailureMessage:
            result.status === "PAST_DUE"
              ? "The provider reports that this membership payment is past due."
              : null,
          cancelledAt:
            lifecycle.agreementStatus === "CANCELED" ? now : undefined,
        },
      })
    }
    if (currentAgreement.vaultSubscriberId) {
      await tx.vaultSubscriber.updateMany({
        where: { id: currentAgreement.vaultSubscriberId },
        data: {
          status:
            result.status === "ACTIVE" && result.cancelAtPeriodEnd
              ? "cancelled"
              : lifecycle.vaultStatus,
          currentPeriodStart: result.currentPeriodStart || undefined,
          currentPeriodEnd: result.currentPeriodEnd || undefined,
          cancelledAt:
            lifecycle.agreementStatus === "CANCELED" ||
            result.cancelAtPeriodEnd
              ? now
              : result.status === "ACTIVE"
                ? null
                : undefined,
        },
      })
    }
    if (currentAgreement.vaultBundleSubscriptionId) {
      await tx.vaultBundleSubscription.updateMany({
        where: { id: currentAgreement.vaultBundleSubscriptionId },
        data: {
          status: lifecycle.vaultStatus,
          currentPeriodStart: result.currentPeriodStart || undefined,
          currentPeriodEnd: result.currentPeriodEnd || undefined,
          cancelledAt:
            lifecycle.agreementStatus === "CANCELED" ? now : undefined,
        },
      })
    }
    const unresolvedOperations = await tx.paymentOperation.findMany({
      where: {
        providerBillingAgreementId: currentAgreement.id,
        providerAccountId: event.providerAccount.id,
        type: {
          in: ["CREATE_SUBSCRIPTION", "CANCEL_SUBSCRIPTION", "RECONCILE"],
        },
        OR: [
          { providerResourceId: null },
          { providerResourceId: externalSubscriptionId },
        ],
        status: {
          in: ["RESERVED", "IN_PROGRESS", "REQUIRES_ACTION", "RETRYABLE_FAILED", "OUTCOME_UNKNOWN"],
        },
      },
      select: {
        id: true,
        type: true,
        requestMetadata: true,
        attemptCount: true,
      },
    })
    for (const operation of unresolvedOperations) {
      const action = subscriptionOperationAction(operation)
      if (!action || !providerSubscriptionOperationConfirmed(action, result)) {
        continue
      }
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: {
          status: "SUCCEEDED",
          providerResourceId: externalSubscriptionId,
          completedAt: now,
          lastErrorCode: null,
          lastErrorMessage: null,
          responseMetadata: {
            providerSubscriptionId: result.providerSubscriptionId,
            status: result.status,
            currentPeriodStart:
              result.currentPeriodStart?.toISOString() || null,
            currentPeriodEnd: result.currentPeriodEnd?.toISOString() || null,
            cancelAtPeriodEnd: result.cancelAtPeriodEnd,
            canonicalProviderConfirmation: true,
            recoveredByWebhookEventId: event.providerEventId,
          },
        },
      })
      await tx.paymentOperationAttempt.updateMany({
        where: {
          operationId: operation.id,
          attemptNumber: operation.attemptCount,
          status: {
            in: [
              "RESERVED",
              "IN_PROGRESS",
              "REQUIRES_ACTION",
              "RETRYABLE_FAILED",
              "OUTCOME_UNKNOWN",
            ],
          },
        },
        data: {
          status: "SUCCEEDED",
          completedAt: now,
          providerResourceId: externalSubscriptionId,
          responseMetadata: {
            canonicalProviderConfirmation: true,
            recoveredByWebhookEventId: event.providerEventId,
          },
        },
      })
    }
  })
  return "PROCESSED" as const
}

async function processPayPalCreatedPaymentMethodWebhook(
  event: NonNullable<Awaited<ReturnType<typeof claimWebhookEvent>>>
) {
  const vault = paypalCreatedVaultReference(event.payload)
  if (!vault) {
    throw new Error("PAYPAL_VAULT_CREATED_REFERENCE_INVALID")
  }

  const existingMethod = await db.providerPaymentMethod.findUnique({
    where: {
      providerAccountId_externalPaymentMethodId: {
        providerAccountId: event.providerAccount.id,
        externalPaymentMethodId: vault.providerPaymentMethodId,
      },
    },
    include: { providerCustomer: { select: { externalCustomerId: true } } },
  })
  if (existingMethod) {
    if (
      existingMethod.studioId !== event.providerAccount.studioId ||
      existingMethod.providerCustomer.externalCustomerId !==
        vault.providerCustomerId
    ) {
      throw new Error("PAYPAL_VAULT_CREATED_IDENTITY_CONFLICT")
    }
    return "PROCESSED" as const
  }

  const externalCustomerIds = [
    vault.providerCustomerId,
    vault.merchantCustomerId,
  ].filter((value): value is string => Boolean(value))
  const customers = await db.providerCustomer.findMany({
    where: {
      providerAccountId: event.providerAccount.id,
      studioId: event.providerAccount.studioId,
      externalCustomerId: { in: [...new Set(externalCustomerIds)] },
      status: "ACTIVE",
    },
  })
  if (customers.length === 0) {
    // PayPal also emits this event for setup-token and other vault flows. If
    // it is not tied to a CURRENT customer, those flows own their own exact
    // confirmation and this signed event has nothing to recover here.
    return "PROCESSED" as const
  }
  if (customers.length !== 1) {
    throw new Error("PAYPAL_VAULT_CREATED_CUSTOMER_AMBIGUOUS")
  }
  const customer = customers[0]
  const operations = await db.paymentOperation.findMany({
    where: {
      providerAccountId: event.providerAccount.id,
      studioId: event.providerAccount.studioId,
      type: "CREATE_PAYMENT",
      status: {
        in: [
          "RESERVED",
          "IN_PROGRESS",
          "REQUIRES_ACTION",
          "SUCCEEDED",
          "RETRYABLE_FAILED",
          "OUTCOME_UNKNOWN",
        ],
      },
      payment: {
        providerCustomerRefId: customer.id,
        providerPaymentMethodRefId: null,
      },
    },
    include: { payment: true },
    orderBy: [{ completedAt: "desc" }, { id: "desc" }],
    take: 5,
  })
  const consentedOperations = operations.filter((operation) =>
    Boolean(
      operation.payment &&
        customerSavedMethodConsentFromCheckoutRequest(
          operation.requestMetadata
        )
    )
  )
  if (consentedOperations.length === 0) {
    // A recurring/setup flow can own the same customer without being a
    // purchase-time customer save. Do not manufacture customer authority.
    return "PROCESSED" as const
  }
  if (consentedOperations.length !== 1) {
    // The webhook has no order ID. Never guess between two purchase-time
    // save requests for the same customer, regardless of local timing.
    throw new Error("PAYPAL_VAULT_CREATED_PAYMENT_AMBIGUOUS")
  }

  const operation = consentedOperations[0]
  const payment = operation.payment
  if (!payment) {
    throw new Error("PAYPAL_VAULT_CREATED_PAYMENT_MISSING")
  }
  if (operation.status !== "SUCCEEDED" || payment.status !== "SUCCEEDED") {
    // A signed vault event can beat the browser/API response. Leave the inbox
    // event retryable until the exact local payment reaches terminal success.
    throw new Error("PAYPAL_VAULT_CREATED_PAYMENT_NOT_READY")
  }
  const responseMetadata = objectRecord(operation.responseMetadata) || {}
  const responseCustomerId = responseMetadata.customerId
  const responsePaymentMethodId = responseMetadata.paymentMethodId
  if (
    (typeof responseCustomerId === "string" &&
      responseCustomerId !== customer.externalCustomerId &&
      responseCustomerId !== vault.providerCustomerId) ||
    (typeof responsePaymentMethodId === "string" &&
      responsePaymentMethodId !== vault.providerPaymentMethodId)
  ) {
    throw new Error("PAYPAL_VAULT_CREATED_OPERATION_IDENTITY_CONFLICT")
  }
  const recoveredResponseMetadata = {
    ...responseMetadata,
    customerId: vault.providerCustomerId,
    paymentMethodId: vault.providerPaymentMethodId,
    paypalVaultRecoveredByWebhookEventId: event.providerEventId,
  }
  await verifyAndPersistCustomerSavedMethod({
    operation: {
      ...operation,
      responseMetadata: recoveredResponseMetadata,
      providerAccount: event.providerAccount,
    },
    payment,
  })
  await db.paymentOperation.update({
    where: { id: operation.id },
    data: {
      responseMetadata: recoveredResponseMetadata as Prisma.InputJsonValue,
    },
  })
  return "PROCESSED" as const
}

async function processPaymentMethodWebhook(
  event: NonNullable<Awaited<ReturnType<typeof claimWebhookEvent>>>,
  current: CurrentWebhookPayload
) {
  if (!current.resourceId) return "IGNORED" as const
  if (
    event.providerAccount.provider === "PAYPAL" &&
    event.eventType.toUpperCase() === "VAULT.PAYMENT-TOKEN.CREATED"
  ) {
    return processPayPalCreatedPaymentMethodWebhook(event)
  }
  const lifecycle = providerPaymentMethodLifecycle(
    current.normalizedStatus || event.eventType
  )
  if (!lifecycle.invalidatesAuthority) {
    return "PROCESSED" as const
  }
  const cancelledFutureBookingIds = await db.$transaction(async (tx) => {
    const authorityLockKey = providerPaymentMethodAuthorityLockKey({
      providerAccountId: event.providerAccount.id,
      externalPaymentMethodId: current.resourceId!,
    })
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${authorityLockKey}, 0))::text AS "lockAcquired"`
    )
    const method = await tx.providerPaymentMethod.findUnique({
      where: {
        providerAccountId_externalPaymentMethodId: {
          providerAccountId: event.providerAccount.id,
          externalPaymentMethodId: current.resourceId!,
        },
      },
    })
    // The verified inbox row remains a durable tombstone even when authority
    // was not persisted yet. The authority writer takes this same advisory
    // lock and checks that inbox before it can create the method.
    if (!method || method.status !== "ACTIVE") return []
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderPaymentMethod" WHERE id = ${method.id} FOR UPDATE`
    )
    const currentMethod = await tx.providerPaymentMethod.findUnique({
      where: { id: method.id },
    })
    if (!currentMethod || currentMethod.status !== "ACTIVE") return []
    const now = new Date()
    const agreements = await tx.providerBillingAgreement.findMany({
      where: {
        providerPaymentMethodId: currentMethod.id,
        status: { in: ["PENDING", "ACTIVE", "PAUSED"] },
      },
      select: {
        id: true,
        billingMode: true,
        currentPeriodEnd: true,
        clientBookingPlanId: true,
        vaultSubscriberId: true,
        vaultBundleSubscriptionId: true,
        clientBookingPlan: {
          select: {
            id: true,
            studioId: true,
            clientId: true,
            kind: true,
            status: true,
            nextChargeAt: true,
            currentIntervalEnd: true,
            billingInterval: true,
            billingIntervalCount: true,
          },
        },
      },
    })
    await tx.providerPaymentMethod.update({
      where: { id: currentMethod.id },
      data: {
        status: lifecycle.status,
        reusable: false,
        revokedAt: lifecycle.status === "REVOKED" ? now : undefined,
        deletedAt: lifecycle.status === "DELETED" ? now : undefined,
      },
    })
    await tx.storedPaymentMandate.updateMany({
      where: { providerPaymentMethodId: currentMethod.id, status: "ACTIVE" },
      data: { status: "REVOKED", revokedAt: now },
    })
    if (agreements.length > 0) {
      await tx.providerBillingAgreement.updateMany({
        where: { id: { in: agreements.map((agreement) => agreement.id) } },
        data: { status: "PAUSED" },
      })
      const bookingPlanIds = agreements
        .map((agreement) => agreement.clientBookingPlanId)
        .filter((id): id is string => Boolean(id))
      if (bookingPlanIds.length > 0) {
        await tx.clientBookingPlan.updateMany({
          where: { id: { in: bookingPlanIds } },
          data: {
            status: "payment_method_required",
            nextChargeAt: null,
            billingFailureMessage:
              "The saved payment method is no longer available. New payment details are required.",
          },
        })
      }

      const scheduledAgreements = agreements.filter(
        (agreement) =>
          agreement.billingMode === "CURRENT_SCHEDULED" &&
          agreement.clientBookingPlan
      )
      const scheduledAgreementIds = scheduledAgreements.map(
        (agreement) => agreement.id
      )
      const [openOperations, openAttempts, latestIncompleteAttempts] =
        scheduledAgreementIds.length > 0
          ? await Promise.all([
              tx.paymentOperation.findMany({
                where: {
                  providerBillingAgreementId: {
                    in: scheduledAgreementIds,
                  },
                  status: {
                    in: [...RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES],
                  },
                },
                select: { providerBillingAgreementId: true },
              }),
              tx.membershipBillingAttempt.findMany({
                where: {
                  providerBillingAgreementId: {
                    in: scheduledAgreementIds,
                  },
                  status: { in: ["SCHEDULED", "PROCESSING"] },
                },
                select: { providerBillingAgreementId: true },
              }),
              tx.membershipBillingAttempt.findMany({
                where: {
                  providerBillingAgreementId: {
                    in: scheduledAgreementIds,
                  },
                  status: { in: ["FAILED", "SKIPPED"] },
                },
                orderBy: [
                  { billingPeriodStart: "desc" },
                  { attemptNumber: "desc" },
                ],
                select: {
                  providerBillingAgreementId: true,
                  status: true,
                  billingPeriodStart: true,
                  billingPeriodEnd: true,
                  retryDecision: true,
                },
              }),
            ])
          : [[], [], []]
      const agreementIdsWithOpenOperations = new Set(
        openOperations
          .map((operation) => operation.providerBillingAgreementId)
          .filter((id): id is string => Boolean(id))
      )
      const agreementIdsWithOpenAttempts = new Set(
        openAttempts
          .map((attempt) => attempt.providerBillingAgreementId)
          .filter((id): id is string => Boolean(id))
      )
      const latestIncompleteAttemptByAgreement = new Map<
        string,
        (typeof latestIncompleteAttempts)[number]
      >()
      for (const attempt of latestIncompleteAttempts) {
        if (
          attempt.providerBillingAgreementId &&
          !latestIncompleteAttemptByAgreement.has(
            attempt.providerBillingAgreementId
          )
        ) {
          latestIncompleteAttemptByAgreement.set(
            attempt.providerBillingAgreementId,
            attempt
          )
        }
      }
      const candidateTargets: RenewalAuthorityLossReservationTarget[] = []
      const blockedPlanIds = new Set<string>()
      for (const agreement of scheduledAgreements) {
        const bookingPlan = agreement.clientBookingPlan
        if (!bookingPlan) continue
        const target = renewalAuthorityLossReservationTarget({
          agreementId: agreement.id,
          billingMode: agreement.billingMode,
          currentPeriodEnd: agreement.currentPeriodEnd,
          hasOpenProviderOperation: agreementIdsWithOpenOperations.has(
            agreement.id
          ),
          hasScheduledOrProcessingAttempt: agreementIdsWithOpenAttempts.has(
            agreement.id
          ),
          plan: bookingPlan,
          latestIncompleteAttempt:
            latestIncompleteAttemptByAgreement.get(agreement.id) || null,
        })
        if (target) candidateTargets.push(target)
        else if (bookingPlan.kind === "MEMBERSHIP") {
          blockedPlanIds.add(bookingPlan.id)
        }
      }
      const releaseTargets =
        dedupeRenewalAuthorityLossReservationTargets(candidateTargets).filter(
          (target) => !blockedPlanIds.has(target.planId)
        )
      const releasedBookingIds: string[] = []
      for (const target of releaseTargets) {
        const released =
          await releaseUnpaidFutureMembershipReservationBookings({
            studioId: target.studioId,
            clientId: target.clientId,
            planId: target.planId,
            intervalStart: target.intervalStart,
            intervalEnd: target.intervalEnd,
            reason:
              "The saved payment method required for this membership renewal was revoked or deleted by the payment provider.",
            source: "provider_payment_method_invalidation",
            tx,
          })
        releasedBookingIds.push(...released)
      }
      const vaultSubscriberIds = agreements
        .map((agreement) => agreement.vaultSubscriberId)
        .filter((id): id is string => Boolean(id))
      if (vaultSubscriberIds.length > 0) {
        await tx.vaultSubscriber.updateMany({
          where: { id: { in: vaultSubscriberIds } },
          data: { status: "past_due" },
        })
      }
      const vaultBundleIds = agreements
        .map((agreement) => agreement.vaultBundleSubscriptionId)
        .filter((id): id is string => Boolean(id))
      if (vaultBundleIds.length > 0) {
        await tx.vaultBundleSubscription.updateMany({
          where: { id: { in: vaultBundleIds } },
          data: { status: "past_due" },
        })
      }
      return releasedBookingIds
    }
    return []
  })
  scheduleCancelledReservationJobs(cancelledFutureBookingIds)
  return "PROCESSED" as const
}

async function processAccountWebhook(
  event: NonNullable<Awaited<ReturnType<typeof claimWebhookEvent>>>
) {
  try {
    await getPaymentProviderAccountService().revalidate(
      event.providerAccount.studioId,
      event.providerAccount.id
    )
    return "PROCESSED" as const
  } catch {
    // A signed account event followed by a failed canonical health read is
    // enough to stop new money from being routed here. Do not revoke the old
    // credential: refunds, reconciliation and in-flight subscriptions may
    // still need it. The inbox event remains retryable so a transient provider
    // outage can be rechecked, while route activation must be explicit again.
    await db.paymentProviderAccount.updateMany({
      where: {
        id: event.providerAccount.id,
        studioId: event.providerAccount.studioId,
        status: { in: ["VERIFYING", "ACTIVE", "RESTRICTED", "ACTION_REQUIRED"] },
      },
      data: {
        status: "RESTRICTED",
        acceptsNewPayments: false,
        lastHealthAt: new Date(),
      },
    })
    throw new Error("ACCOUNT_REVALIDATION_FAILED")
  }
}

async function processClaimedWebhook(
  event: NonNullable<Awaited<ReturnType<typeof claimWebhookEvent>>>
) {
  const current = currentPayload(event.payload)
  if (!current) throw new Error("WEBHOOK_NORMALIZED_PAYLOAD_INVALID")
  if (current.resourceType === "PAYMENT") {
    return processPaymentWebhook(event, current)
  }
  if (current.resourceType === "REFUND") {
    return processRefundWebhook(event, current)
  }
  if (current.resourceType === "SUBSCRIPTION") {
    return processSubscriptionWebhook(event, current)
  }
  if (current.resourceType === "PAYMENT_METHOD") {
    return processPaymentMethodWebhook(event, current)
  }
  if (current.resourceType === "ACCOUNT") {
    return processAccountWebhook(event)
  }
  if (current.resourceType === "DISPUTE") {
    return processDisputeWebhook(event, current)
  }
  if (
    current.resourceType === "UNKNOWN" &&
    event.eventType.toUpperCase().startsWith("DISPUTE_")
  ) {
    // A provider-specific dispute event without a trustworthy dispute
    // identity is not an ignorable unknown. Keep it retryable/dead-lettered
    // so account disable and retirement remain blocked for owner review.
    throw new Error("DISPUTE_NORMALIZATION_FAILED")
  }
  if (
    current.resourceType === "PAYOUT" ||
    current.resourceType === "UNKNOWN"
  ) {
    return "IGNORED" as const
  }
  throw new Error(`WEBHOOK_${current.resourceType}_PROCESSOR_PENDING`)
}

export async function processProviderWebhookInbox(input: {
  limit?: number
  workerId?: string
  eventIds?: string[]
}) {
  const eventIds = input.eventIds
    ? [...new Set(input.eventIds.filter((id) => typeof id === "string" && id.length > 0))]
        .slice(0, 100)
    : null
  const limit = eventIds
    ? Math.max(1, eventIds.length)
    : Math.min(100, Math.max(1, Math.trunc(input.limit || 25)))
  const workerId = input.workerId || `provider-webhooks:${process.pid}`
  const now = new Date()
  const candidates = await db.providerWebhookEvent.findMany({
    where: {
      ...(eventIds ? { id: { in: eventIds } } : {}),
      status: { in: ["RECEIVED", "PROCESSING", "RETRYABLE_FAILED"] },
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      AND: [
        {
          OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
        },
      ],
    },
    orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    take: limit,
    select: { id: true },
  })
  const summary = { selected: candidates.length, processed: 0, ignored: 0, retrying: 0, deadLetter: 0 }
  for (const candidate of candidates) {
    const event = await claimWebhookEvent(candidate.id, workerId)
    if (!event) continue
    try {
      const status = await processClaimedWebhook(event)
      await finishWebhookEvent({ eventId: event.id, workerId, status })
      if (status === "PROCESSED") summary.processed += 1
      else summary.ignored += 1
    } catch (error) {
      const code =
        error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
          ? error.message
          : "PROVIDER_WEBHOOK_PROCESSING_FAILED"
      const dead =
        event.attemptCount >= MAX_WEBHOOK_ATTEMPTS ||
        code === "PAYMENT_IDENTITY_MISMATCH" ||
        code === "REFUND_ACCOUNT_SCOPE_MISMATCH" ||
        code === "SUBSCRIPTION_IDENTITY_MISMATCH" ||
        code === "SUBSCRIPTION_BILLING_MODE_MISMATCH" ||
        code === "SUBSCRIPTION_TERMINAL_STATE_CONFLICT" ||
        code === "DISPUTE_ACCOUNT_IDENTITY_MISMATCH" ||
        code === "DISPUTE_PAYMENT_IDENTITY_AMBIGUOUS" ||
        code === "DISPUTE_PAYMENT_IDENTITY_MISMATCH" ||
        code === "MEMBERSHIP_ENTITLEMENT_REVIEW_REQUIRED"
      await finishWebhookEvent({
        eventId: event.id,
        workerId,
        status: dead ? "DEAD_LETTER" : "RETRYABLE_FAILED",
        errorCode: code,
        errorMessage: dead
          ? "Webhook requires manual review."
          : "Webhook will be retried.",
        nextAttemptAt: dead
          ? null
          : new Date(Date.now() + providerWebhookRetryDelayMs(event.attemptCount)),
      })
      if (dead) summary.deadLetter += 1
      else summary.retrying += 1
    }
  }
  return summary
}
