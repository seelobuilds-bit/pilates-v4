import { Prisma, type Payment, type PaymentAccount } from "@prisma/client"
import { db } from "@/lib/db"
import { syncRyftAccount } from "@/lib/ryft-account-service"
import { reconcileRyftRefundEvent } from "@/lib/payment-refund-service"
import { failStorePaymentAndReleaseInventory } from "@/lib/commerce-payment-fulfillment"
import {
  confirmAndFulfilCapturedRyftCheckout,
  recoverableRyftCheckoutKind,
} from "@/lib/ryft-captured-fulfillment"
import { RyftPaymentOperationError } from "@/lib/ryft-payment-service"
import { ryftPaymentSessionPaymentMethodId } from "@/lib/ryft/payment-method"
import { createRyftClient } from "@/lib/ryft/client"
import { assertRyftPaymentIdentity } from "@/lib/ryft/state"
import { readRyftPayoutMethodReadinessEvidence } from "@/lib/ryft-account-state"
import { recoverCapturedMobileRyftBooking } from "@/lib/ryft-mobile-booking-recovery"
import {
  classifyRyftEvent,
  getRyftEventResourceId,
  getRyftPayoutMethodReadinessEvidence,
  mapRyftPaymentEventStatus,
  resolveRyftPaymentProjectionStatus,
  type RyftWebhookEvent,
  type RyftEventFamily,
} from "@/lib/ryft-webhook-event"

const PROVIDER = "RYFT" as const
const COMMITTED_REFUND_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
] as const

export type RyftProjectionResult = {
  status: "PROCESSED" | "IGNORED"
  family: RyftEventFamily
  detail: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function metadataString(data: Record<string, unknown>, key: string) {
  if (!isRecord(data.metadata)) return null
  const value = data.metadata[key]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

async function resolveEventPayment(event: RyftWebhookEvent, accountScopeId: string) {
  const paymentSessionId = getRyftEventResourceId(event)
  const metadataPaymentId =
    metadataString(event.data, "localPaymentId") || metadataString(event.data, "paymentId")

  const payment = await db.payment.findFirst({
    where: {
      provider: PROVIDER,
      providerAccountScopeId: accountScopeId,
      OR: [
        ...(paymentSessionId ? [{ providerPaymentSessionId: paymentSessionId }] : []),
        ...(metadataPaymentId ? [{ id: metadataPaymentId }] : []),
      ],
    },
  })
  return payment || null
}

function paymentMethodId(data: Record<string, unknown>) {
  return ryftPaymentSessionPaymentMethodId(data.paymentMethod)
}

function customerId(data: Record<string, unknown>) {
  return isRecord(data.customerDetails) && typeof data.customerDetails.id === "string"
    ? data.customerDetails.id
    : null
}

async function projectPaymentEvent(
  event: RyftWebhookEvent,
  accountScopeId: string,
): Promise<RyftProjectionResult> {
  const mappedStatus = mapRyftPaymentEventStatus(event.eventType)
  if (!mappedStatus) {
    return { status: "PROCESSED", family: "payment", detail: "Payment event retained for audit" }
  }

  const payment = await resolveEventPayment(event, accountScopeId)
  if (!payment) {
    return { status: "IGNORED", family: "payment", detail: "No Current payment matched the Ryft session" }
  }

  const providerPaymentSessionId = getRyftEventResourceId(event)
  let status = mappedStatus
  if (event.eventType === "PaymentSession.capture_failed") {
    if (!providerPaymentSessionId) {
      throw new Error("Ryft capture failure did not identify a Payment Session")
    }
    // A capture-failed event can race a later successful provider transition.
    // Re-read the authoritative session before releasing any entitlement or
    // inventory; a captured session always wins over an older failure event.
    const currentSession = await createRyftClient().paymentSessions.get(
      providerPaymentSessionId,
      accountScopeId === "platform" ? {} : { accountId: accountScopeId },
    )
    assertRyftPaymentIdentity(currentSession, {
      id: providerPaymentSessionId,
      amount: Math.trunc(payment.amount),
      currency: payment.currency,
    })
    if (currentSession.status === "Captured") status = "SUCCEEDED"
  }
  const lastError = typeof event.data.lastError === "string" ? event.data.lastError : null
  const projection = await db.$transaction(async (tx) => {
    // Refund reservation/reconciliation takes this same lock. Reloading both
    // compatibility status and committed ledger rows while holding it prevents
    // a stale captured event from overwriting a concurrently completed refund.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
    )
    const current = await tx.payment.findUnique({
      where: { id: payment.id },
      include: {
        refunds: {
          where: { status: { in: [...COMMITTED_REFUND_STATUSES] } },
          select: { id: true },
          take: 1,
        },
      },
    })
    if (
      !current ||
      current.provider !== PROVIDER ||
      current.providerAccountScopeId !== accountScopeId
    ) {
      throw new Error("Ryft payment ownership changed during webhook projection")
    }

    const refundCommitted =
      current.status === "REFUNDED" ||
      current.status === "PARTIALLY_REFUNDED" ||
      current.refunds.length > 0
    const projectedStatus = resolveRyftPaymentProjectionStatus(current.status, status)
    const updated = await tx.payment.update({
      where: { id: current.id },
      data: {
        status: projectedStatus,
        providerPaymentSessionId:
          providerPaymentSessionId || current.providerPaymentSessionId,
        providerCustomerId: customerId(event.data) || current.providerCustomerId,
        providerPaymentMethodId:
          paymentMethodId(event.data) || current.providerPaymentMethodId,
        failureMessage:
          projectedStatus === "FAILED"
            ? status === "FAILED"
              ? lastError || "Payment was declined by Ryft"
              : current.failureMessage
            : null,
      },
    })
    return { payment: updated, projectedStatus, refundCommitted }
  })

  const projectedPayment = projection.payment
  const projectedStatus = projection.projectedStatus
  const paymentWasRefunded = projection.refundCommitted

  let fulfilmentDetail: string | null = null
  if (
    projectedStatus === "FAILED" &&
    isRecord(projectedPayment.checkoutContext) &&
    projectedPayment.checkoutContext.kind === "store_order"
  ) {
    const release = await failStorePaymentAndReleaseInventory(
      projectedPayment.id,
      lastError || `Ryft reported ${event.eventType}`,
    )
    fulfilmentDetail = release.released
      ? "store inventory released"
      : `store inventory unchanged (${release.reason.toLowerCase()})`
  }
  const checkoutKind = isRecord(projectedPayment.checkoutContext)
    ? projectedPayment.checkoutContext.kind
    : null
  if (status === "SUCCEEDED" && !paymentWasRefunded) {
    try {
      if (checkoutKind === "mobile_booking") {
        const capturedSessionId =
          providerPaymentSessionId || projectedPayment.providerPaymentSessionId
        if (!capturedSessionId) {
          throw new Error("Captured Ryft mobile booking has no Payment Session id")
        }
        const recovery = await recoverCapturedMobileRyftBooking({
          paymentId: projectedPayment.id,
          paymentSessionId: capturedSessionId,
        })
        fulfilmentDetail = `mobile booking ${recovery.outcome.toLowerCase()}`
      } else if (
        isRecord(projectedPayment.checkoutContext) &&
        recoverableRyftCheckoutKind(projectedPayment.checkoutContext)
      ) {
        const capturedSessionId =
          providerPaymentSessionId || projectedPayment.providerPaymentSessionId
        if (!capturedSessionId) {
          throw new Error("Captured Ryft commerce event has no Payment Session id")
        }
        const fulfilment = await confirmAndFulfilCapturedRyftCheckout({
          paymentId: projectedPayment.id,
          paymentSessionId: capturedSessionId,
        })
        fulfilmentDetail = `${fulfilment.kind} ${fulfilment.outcome.toLowerCase()}`
      }
    } catch (error) {
      if (
        error instanceof RyftPaymentOperationError &&
        error.code === "RYFT_PAYMENT_ALREADY_REFUNDED"
      ) {
        // A refund can be reserved after the projection lock is released but
        // before fulfilment confirms the capture. Confirmation re-locks Payment
        // and detects it; the capture event is then a successful ignored replay.
        fulfilmentDetail = "duplicate capture ignored because a refund is committed"
      } else {
        throw error
      }
    }
  } else if (status === "SUCCEEDED" && paymentWasRefunded) {
    fulfilmentDetail = "duplicate capture ignored because a refund is committed"
  }

  return {
    status: "PROCESSED",
    family: "payment",
    detail: fulfilmentDetail
      ? `Payment marked ${projectedStatus}; ${fulfilmentDetail}`
      : `Payment marked ${projectedStatus}`,
  }
}

async function projectRefundEvent(
  event: RyftWebhookEvent,
  accountScopeId: string,
): Promise<RyftProjectionResult> {
  const payment = await resolveEventPayment(event, accountScopeId)
  if (!payment) {
    return { status: "IGNORED", family: "refund", detail: "No Current payment matched the Ryft refund" }
  }

  const paymentSessionId = getRyftEventResourceId(event)
  if (!paymentSessionId) {
    throw new Error("Ryft refund event did not identify a Payment Session")
  }
  const result = await reconcileRyftRefundEvent({
    accountScopeId,
    paymentSessionId,
    eventId: event.id,
    eventCreatedAt: new Date(event.createdTimestamp * 1_000),
  })
  if (result.ignored) {
    return { status: "IGNORED", family: "refund", detail: result.reason }
  }
  return {
    status: "PROCESSED",
    family: "refund",
    detail: `Refund ledger reconciled (${result.transactionCount} provider transactions)`,
  }
}

function accountMetadataId(event: RyftWebhookEvent, key: string) {
  return metadataString(event.data, key)
}

async function resolveRyftPaymentAccount(event: RyftWebhookEvent): Promise<PaymentAccount | null> {
  const providerAccountId =
    event.accountId || (typeof event.data.id === "string" && event.data.id.startsWith("ac_") ? event.data.id : null)
  if (providerAccountId) {
    const byProviderId = await db.paymentAccount.findFirst({
      where: { provider: PROVIDER, providerAccountId },
    })
    if (byProviderId) return byProviderId
  }

  const localId = accountMetadataId(event, "paymentAccountId")
  if (!localId) return null
  const draft = await db.paymentAccount.findFirst({ where: { id: localId, provider: PROVIDER } })
  if (!draft) return null

  const claimedStudioId = accountMetadataId(event, "studioId")
  if (claimedStudioId && claimedStudioId !== draft.studioId) {
    throw new Error("Ryft account metadata did not match the local studio")
  }
  if (providerAccountId && draft.providerAccountId !== providerAccountId) {
    return db.paymentAccount.update({
      where: { id: draft.id },
      data: { providerAccountId },
    })
  }
  return draft
}

async function projectAccountEvent(event: RyftWebhookEvent): Promise<RyftProjectionResult> {
  const account = await resolveRyftPaymentAccount(event)
  if (!account) {
    return { status: "IGNORED", family: "account", detail: "No Current account matched the Ryft event" }
  }

  const payoutMethodReadiness = getRyftPayoutMethodReadinessEvidence(
    event,
    account.currency,
    readRyftPayoutMethodReadinessEvidence(account.metadata, account.currency),
  )
  // Account and Person events are invalidation signals only: their payloads do
  // not prove that a Hosted bank account exists. PayoutMethod events, however,
  // contain the method status and currency and can safely update that evidence.
  await syncRyftAccount(account, {
    ...(payoutMethodReadiness ? { payoutMethodReadiness } : {}),
  })
  return {
    status: "PROCESSED",
    family: "account",
    detail: payoutMethodReadiness
      ? `Account synchronized; ${account.currency.toUpperCase()} payout readiness updated from ${event.eventType}`
      : "Account synchronized; known payout readiness preserved",
  }
}

function jsonMetadata(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}

async function projectCustomerEvent(
  event: RyftWebhookEvent,
  accountScopeId: string,
): Promise<RyftProjectionResult> {
  const providerResourceId = getRyftEventResourceId(event)
  if (!providerResourceId) {
    return { status: "IGNORED", family: "customer", detail: "Customer resource id was absent" }
  }

  if (event.eventType.startsWith("PaymentMethod.")) {
    const existing = await db.paymentMethodReference.findFirst({
      where: {
        provider: PROVIDER,
        accountScopeId,
        providerPaymentMethodId: providerResourceId,
      },
    })
    if (!existing) {
      return { status: "IGNORED", family: "customer", detail: "Payment method was not mapped locally" }
    }
    const card = isRecord(event.data.card) ? event.data.card : {}
    const deleted = event.eventType === "PaymentMethod.deleted"
    await db.paymentMethodReference.update({
      where: { id: existing.id },
      data: {
        status: deleted ? "DELETED" : "ACTIVE",
        reusable: deleted ? false : existing.reusable,
        brand: typeof card.scheme === "string" ? card.scheme : existing.brand,
        last4: typeof card.last4 === "string" ? card.last4 : existing.last4,
        expiryMonth:
          typeof card.expiryMonth === "string" && /^\d{1,2}$/.test(card.expiryMonth)
            ? Number(card.expiryMonth)
            : existing.expiryMonth,
        expiryYear:
          typeof card.expiryYear === "string" && /^\d{4}$/.test(card.expiryYear)
            ? Number(card.expiryYear)
            : existing.expiryYear,
        metadata: jsonMetadata({
          providerDeletedAt: deleted ? new Date(event.createdTimestamp * 1000).toISOString() : null,
          lastProviderEventId: event.id,
        }),
      },
    })
    return { status: "PROCESSED", family: "customer", detail: "Payment method synchronized" }
  }

  const customer = await db.paymentCustomer.findFirst({
    where: {
      provider: PROVIDER,
      accountScopeId,
      providerCustomerId: providerResourceId,
    },
  })
  if (!customer) {
    return { status: "IGNORED", family: "customer", detail: "Customer was not mapped locally" }
  }

  const deleted = event.eventType === "Customer.deleted"
  await db.$transaction(async (tx) => {
    await tx.paymentCustomer.update({
      where: { id: customer.id },
      data: {
        emailSnapshot:
          typeof event.data.email === "string" ? event.data.email : customer.emailSnapshot,
        metadata: jsonMetadata({
          providerMetadata: isRecord(event.data.metadata) ? event.data.metadata : null,
          providerDeletedAt: deleted ? new Date(event.createdTimestamp * 1000).toISOString() : null,
          lastProviderEventId: event.id,
        }),
      },
    })
    if (deleted) {
      await tx.paymentMethodReference.updateMany({
        where: {
          provider: PROVIDER,
          accountScopeId,
          providerCustomerId: providerResourceId,
        },
        data: { status: "DELETED", reusable: false },
      })
    }
  })
  return { status: "PROCESSED", family: "customer", detail: "Customer synchronized" }
}

export async function projectRyftWebhookEvent(input: {
  event: RyftWebhookEvent
  accountScopeId: string
}): Promise<RyftProjectionResult> {
  const family = classifyRyftEvent(input.event.eventType)
  switch (family) {
    case "account":
      return projectAccountEvent(input.event)
    case "payment":
      return projectPaymentEvent(input.event, input.accountScopeId)
    case "refund":
      return projectRefundEvent(input.event, input.accountScopeId)
    case "customer":
      return projectCustomerEvent(input.event, input.accountScopeId)
    case "subscription":
    case "payout":
    case "dispute":
      return { status: "PROCESSED", family, detail: `${family} event retained for audit` }
    default:
      return { status: "IGNORED", family, detail: "Unknown forward-compatible event retained" }
  }
}

export function ryftWebhookPayloadJson(event: RyftWebhookEvent): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(event)) as Prisma.InputJsonValue
}

export type RyftPaymentProjectionFixture = Pick<
  Payment,
  "amount" | "providerPaymentSessionId" | "providerCustomerId" | "providerPaymentMethodId"
>
