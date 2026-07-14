import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { assertPaymentOperationReplayMatches } from "@/lib/payments/operations"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { createRyftClient, type RyftClient } from "@/lib/ryft/client"
import {
  resolveRyftOffSessionSettlementState,
  type RyftOffSessionSettlementState,
} from "@/lib/ryft-off-session-result"
import { ryftPaymentSessionPaymentMethodId } from "@/lib/ryft/payment-method"
import { mapRyftPaymentSessionState } from "@/lib/ryft/state"
import type {
  RyftPaymentSession,
  RyftPaymentType,
} from "@/lib/ryft/types"
import {
  assertRyftStoredPaymentAuthority,
  requiredStoredPaymentText as requiredText,
  StoredPaymentAuthorityError,
} from "@/lib/ryft-stored-payment-authority"
import {
  buildRyftStoredPaymentOperationReservation,
  normalizeRyftStoredPaymentChargeInput,
  type ChargeRyftStoredPaymentMethodInput,
} from "@/lib/ryft-stored-payment-operation"

export {
  assertRyftStoredPaymentAuthority,
  StoredPaymentAuthorityError,
  type ProviderStoredCredentialUsage,
} from "@/lib/ryft-stored-payment-authority"
export {
  buildRyftStoredPaymentOperationReservation,
  type ChargeRyftStoredPaymentMethodInput,
} from "@/lib/ryft-stored-payment-operation"

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function sessionPaymentMethodId(session: RyftPaymentSession) {
  return ryftPaymentSessionPaymentMethodId(session.paymentMethod)
}

function assertInitialRyftLineage(input: {
  session: RyftPaymentSession
  initialProviderPaymentId: string
  providerCustomerId: string
  providerPaymentMethodId: string
}) {
  if (input.session.id !== input.initialProviderPaymentId || input.session.status !== "Captured") {
    throw new StoredPaymentAuthorityError("Initial Ryft Payment Session is not captured")
  }
  if (input.session.customerDetails?.id !== input.providerCustomerId) {
    throw new StoredPaymentAuthorityError("Initial Ryft payment belongs to another customer")
  }
  if (sessionPaymentMethodId(input.session) !== input.providerPaymentMethodId) {
    throw new StoredPaymentAuthorityError(
      "Initial Ryft payment does not contain the authorized stored payment method"
    )
  }
}

function json(value: Prisma.InputJsonValue | undefined) {
  return value === undefined ? undefined : value
}

export type ChargeRyftStoredPaymentMethodResult = {
  paymentId: string
  providerPaymentSessionId: string
  state: RyftOffSessionSettlementState
  session: RyftPaymentSession
}

const COMMITTED_REFUND_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
] as const

function embeddedRefundTransactions(session: RyftPaymentSession) {
  const candidate = session.transactions
  const items = Array.isArray(candidate)
    ? candidate
    : isRecord(candidate) && Array.isArray(candidate.items)
      ? candidate.items
      : []
  return items.filter(isRecord).map((transaction) => ({
    type: typeof transaction.type === "string" ? transaction.type : undefined,
    status: typeof transaction.status === "string" ? transaction.status : undefined,
  }))
}

function localRefundCommitted(payment: {
  status: string
  refunds: readonly { id: string }[]
}) {
  return (
    payment.status === "REFUNDED" ||
    payment.status === "PARTIALLY_REFUNDED" ||
    payment.refunds.length > 0
  )
}

async function listMatchingRyftPaymentSessions(input: {
  client: RyftClient
  accountScopeId: string
  paymentId: string
  createdAt: Date
}) {
  const matches: RyftPaymentSession[] = []
  let startsAfter: string | undefined
  let observed = 0
  let pages = 0
  for (;;) {
    const page = await input.client.paymentSessions.list(
      {
        startTimestamp: Math.floor((input.createdAt.getTime() - 60_000) / 1_000),
        endTimestamp: Math.floor((Date.now() + 60_000) / 1_000),
        limit: 50,
        ...(startsAfter ? { startsAfter } : {}),
      },
      { accountId: input.accountScopeId }
    )
    pages += 1
    observed += page.items.length
    matches.push(
      ...page.items.filter((session) => session.metadata?.paymentId === input.paymentId)
    )
    if (!page.paginationToken) return matches
    if (page.paginationToken === startsAfter || pages >= 200 || observed >= 10_000) {
      throw new StoredPaymentAuthorityError(
        "Ryft Payment Session reconciliation could not be paginated safely"
      )
    }
    startsAfter = page.paginationToken
  }
}

function assertOffSessionResponse(input: {
  session: RyftPaymentSession
  expectedId?: string | null
  paymentId: string
  studioId: string
  clientId: string
  providerCustomerId: string
  providerPaymentMethodId: string
  amountMinor: number
  currency: string
  paymentType: RyftPaymentType
  initialProviderPaymentId: string
}) {
  if (input.expectedId && input.session.id !== input.expectedId) {
    throw new StoredPaymentAuthorityError("Ryft returned a different Payment Session")
  }
  if (
    input.session.amount !== input.amountMinor ||
    normalizeCurrencyCode(input.session.currency) !== input.currency
  ) {
    throw new StoredPaymentAuthorityError("Ryft off-session amount or currency changed")
  }
  if (input.session.paymentType !== input.paymentType) {
    throw new StoredPaymentAuthorityError("Ryft off-session payment type changed")
  }
  if (input.session.previousPayment?.id !== input.initialProviderPaymentId) {
    throw new StoredPaymentAuthorityError("Ryft previous-payment lineage changed")
  }
  if (
    input.session.metadata?.paymentId !== input.paymentId ||
    input.session.metadata?.studioId !== input.studioId ||
    input.session.metadata?.clientId !== input.clientId
  ) {
    throw new StoredPaymentAuthorityError("Ryft off-session payment metadata changed")
  }
  if (input.session.customerDetails?.id !== input.providerCustomerId) {
    throw new StoredPaymentAuthorityError("Ryft off-session customer changed")
  }
  if (sessionPaymentMethodId(input.session) !== input.providerPaymentMethodId) {
    throw new StoredPaymentAuthorityError("Ryft off-session payment method changed")
  }
}

async function projectRyftOffSessionResult(input: {
  paymentId: string
  operationId: string
  session: RyftPaymentSession
}): Promise<ChargeRyftStoredPaymentMethodResult> {
  const mappedState = mapRyftPaymentSessionState(input.session.status)
  const paymentStatus =
    mappedState === "SUCCEEDED"
      ? "SUCCEEDED"
      : mappedState === "FAILED" || mappedState === "CANCELED"
        ? "FAILED"
        : "PROCESSING"
  const operationStatus =
    mappedState === "SUCCEEDED"
      ? "SUCCEEDED"
      : mappedState === "FAILED" || mappedState === "CANCELED"
        ? "TERMINAL_FAILED"
        : mappedState === "REQUIRES_ACTION"
          ? "REQUIRES_ACTION"
          : "IN_PROGRESS"
  const state = await db.$transaction(async (tx) => {
    // Refund reservation and reconciliation take this same lock. Reloading the
    // compatibility status and committed refund ledger prevents a captured
    // provider replay from overwriting REFUNDED and then granting entitlement.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE`
    )
    const [payment, operation] = await Promise.all([
      tx.payment.findUnique({
        where: { id: input.paymentId },
        include: {
          refunds: {
            where: { status: { in: [...COMMITTED_REFUND_STATUSES] } },
            select: { id: true },
            take: 1,
          },
        },
      }),
      tx.paymentOperation.findUnique({ where: { id: input.operationId } }),
    ])
    if (
      !payment ||
      payment.provider !== "RYFT" ||
      !operation ||
      operation.provider !== "RYFT" ||
      operation.paymentId !== payment.id ||
      operation.accountScopeId !== payment.providerAccountScopeId
    ) {
      throw new StoredPaymentAuthorityError(
        "Ryft off-session payment ownership changed during projection"
      )
    }
    if (
      (payment.providerPaymentSessionId &&
        payment.providerPaymentSessionId !== input.session.id) ||
      (operation.providerResourceId && operation.providerResourceId !== input.session.id)
    ) {
      throw new StoredPaymentAuthorityError(
        "Ryft off-session Payment Session changed during projection"
      )
    }

    const settlement = resolveRyftOffSessionSettlementState({
      mappedState,
      sessionAmount: input.session.amount,
      refundedAmount: input.session.refundedAmount,
      localRefundCommitted: localRefundCommitted(payment),
      transactions: embeddedRefundTransactions(input.session),
    })
    if (settlement.refundCommitted) {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          providerPaymentSessionId: input.session.id,
          providerCustomerId: input.session.customerDetails?.id || undefined,
          providerPaymentMethodId: sessionPaymentMethodId(input.session) || undefined,
        },
      })
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: {
          providerResourceId: input.session.id,
          status: "TERMINAL_FAILED",
          completedAt: new Date(),
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: "RYFT_OFF_SESSION_REFUNDED",
          lastErrorMessage: "A refunded Ryft charge cannot settle entitlement",
          responseMetadata: {
            paymentSessionStatus: input.session.status,
            refundCommitted: true,
            providerRefundCommitted: settlement.providerRefundCommitted,
            refundTransactionObserved: settlement.refundTransactionObserved,
            refundedAmount: settlement.refundedAmount,
          },
        },
      })
      return settlement.state
    }

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        providerPaymentSessionId: input.session.id,
        providerCustomerId: input.session.customerDetails?.id || undefined,
        providerPaymentMethodId: sessionPaymentMethodId(input.session) || undefined,
        status: paymentStatus,
        failureMessage:
          paymentStatus === "FAILED"
            ? input.session.lastError?.message || input.session.lastError?.code || "Ryft charge failed"
            : null,
      },
    })
    await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        providerResourceId: input.session.id,
        status: operationStatus,
        completedAt:
          operationStatus === "SUCCEEDED" || operationStatus === "TERMINAL_FAILED"
            ? new Date()
            : null,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        responseMetadata: {
          paymentSessionStatus: input.session.status,
          refundCommitted: false,
        },
      },
    })
    return settlement.state
  })
  return {
    paymentId: input.paymentId,
    providerPaymentSessionId: input.session.id,
    state,
    session: input.session,
  }
}

/**
 * Safe Ryft MIT charge primitive used by recurring workers and ad-hoc
 * CARD_ON_FILE routes. It always creates the local Payment and durable
 * operation first. A retry after an uncertain POST performs discovery only;
 * it never blindly creates a second Payment Session.
 */
export async function chargeRyftStoredPaymentMethod(
  input: ChargeRyftStoredPaymentMethodInput
): Promise<ChargeRyftStoredPaymentMethodResult> {
  const normalized = normalizeRyftStoredPaymentChargeInput(input)

  const [method, consent, initialLocalPayment] = await Promise.all([
    db.paymentMethodReference.findFirst({
      where: {
        provider: "RYFT",
        accountScopeId: normalized.accountScopeId,
        providerPaymentMethodId: normalized.providerPaymentMethodId,
        providerCustomerId: normalized.providerCustomerId,
        studioId: normalized.studioId,
        clientId: normalized.clientId,
      },
    }),
    db.storedPaymentConsent.findFirst({
      where: {
        provider: "RYFT",
        accountScopeId: normalized.accountScopeId,
        providerPaymentMethodId: normalized.providerPaymentMethodId,
        initialProviderPaymentId: normalized.initialProviderPaymentId,
        usage: normalized.usage,
        status: "ACTIVE",
        studioId: normalized.studioId,
        clientId: normalized.clientId,
      },
      orderBy: { consentVersion: "desc" },
    }),
    db.payment.findFirst({
      where: {
        provider: "RYFT",
        providerAccountScopeId: normalized.accountScopeId,
        providerPaymentSessionId: normalized.initialProviderPaymentId,
        studioId: normalized.studioId,
        clientId: normalized.clientId,
        status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"] },
      },
    }),
  ])
  if (!method || !consent || !initialLocalPayment) {
    throw new StoredPaymentAuthorityError(
      "Ryft stored method, consent, or captured initial payment is missing"
    )
  }
  assertRyftStoredPaymentAuthority({
    authority: { method, consent },
    ...normalized,
  })

  const reservation = buildRyftStoredPaymentOperationReservation(normalized)
  const { payment, operation } = await db.$transaction(async (tx) => {
    const existingPayment = await tx.payment.findUnique({ where: { id: normalized.paymentId } })
    if (
      existingPayment &&
      (existingPayment.provider !== "RYFT" ||
        existingPayment.providerAccountScopeId !== normalized.accountScopeId ||
        existingPayment.providerCustomerId !== normalized.providerCustomerId ||
        existingPayment.providerPaymentMethodId !== normalized.providerPaymentMethodId ||
        existingPayment.studioId !== normalized.studioId ||
        existingPayment.clientId !== normalized.clientId ||
        existingPayment.amount !== normalized.amountMinor ||
        normalizeCurrencyCode(existingPayment.currency) !== normalized.currency)
    ) {
      throw new StoredPaymentAuthorityError(
        "Payment id was replayed with different immutable Ryft charge details"
      )
    }
    const payment =
      existingPayment ||
      (await tx.payment.create({
        data: {
          id: normalized.paymentId,
          provider: "RYFT",
          providerAccountScopeId: normalized.accountScopeId,
          providerCustomerId: normalized.providerCustomerId,
          providerPaymentMethodId: normalized.providerPaymentMethodId,
          amount: normalized.amountMinor,
          currency: normalized.currency,
          status: "PENDING",
          origin: "BOOKING",
          collectionMethod: "CARD_ON_FILE",
          description: normalized.description,
          checkoutContext: json(normalized.checkoutContext),
          studioId: normalized.studioId,
          clientId: normalized.clientId,
        },
      }))
    const existingOperation = await tx.paymentOperation.findUnique({
      where: {
        provider_accountScopeId_operationKey: {
          provider: "RYFT",
          accountScopeId: normalized.accountScopeId,
          operationKey: reservation.operationKey,
        },
      },
    })
    if (existingOperation) {
      assertPaymentOperationReplayMatches(
        existingOperation.requestFingerprint,
        reservation.requestFingerprint
      )
      const requestMetadata = isRecord(existingOperation.requestMetadata)
        ? existingOperation.requestMetadata
        : null
      if (
        existingOperation.paymentId !== payment.id ||
        existingOperation.type !== reservation.type ||
        existingOperation.studioId !== reservation.studioId ||
        existingOperation.amountMinor !== reservation.amountMinor ||
        normalizeCurrencyCode(existingOperation.currency || "") !== normalized.currency ||
        requestMetadata?.usage !== reservation.requestMetadata.usage ||
        requestMetadata?.initialProviderPaymentId !==
          reservation.requestMetadata.initialProviderPaymentId
      ) {
        throw new StoredPaymentAuthorityError(
          "Ryft operation reservation does not match the stored-method charge"
        )
      }
      return { payment, operation: existingOperation }
    }
    const operation = await tx.paymentOperation.create({
      data: reservation,
    })
    return { payment, operation }
  })

  const client = createRyftClient()
  if (payment.providerPaymentSessionId || operation.providerResourceId) {
    const providerPaymentSessionId = requiredText(
      payment.providerPaymentSessionId || operation.providerResourceId,
      "Ryft Payment Session id"
    )
    const session = await client.paymentSessions.get(providerPaymentSessionId, {
      accountId: normalized.accountScopeId,
    })
    assertOffSessionResponse({
      session,
      expectedId: providerPaymentSessionId,
      paymentId: payment.id,
      studioId: normalized.studioId,
      clientId: normalized.clientId,
      providerCustomerId: normalized.providerCustomerId,
      providerPaymentMethodId: normalized.providerPaymentMethodId,
      amountMinor: normalized.amountMinor,
      currency: normalized.currency,
      paymentType: normalized.usage === "RECURRING" ? "Recurring" : "Unscheduled",
      initialProviderPaymentId: normalized.initialProviderPaymentId,
    })
    return projectRyftOffSessionResult({ paymentId: payment.id, operationId: operation.id, session })
  }

  const [initialSession, discovered] = await Promise.all([
    client.paymentSessions.get(normalized.initialProviderPaymentId, {
      accountId: normalized.accountScopeId,
    }),
    listMatchingRyftPaymentSessions({
      client,
      accountScopeId: normalized.accountScopeId,
      paymentId: payment.id,
      createdAt: operation.createdAt,
    }),
  ])
  assertInitialRyftLineage({
    session: initialSession,
    initialProviderPaymentId: normalized.initialProviderPaymentId,
    providerCustomerId: normalized.providerCustomerId,
    providerPaymentMethodId: normalized.providerPaymentMethodId,
  })
  if (discovered.length > 1) {
    throw new StoredPaymentAuthorityError(
      "Multiple Ryft Payment Sessions identify the same reserved off-session charge"
    )
  }
  if (discovered[0]) {
    assertOffSessionResponse({
      session: discovered[0],
      paymentId: payment.id,
      studioId: normalized.studioId,
      clientId: normalized.clientId,
      providerCustomerId: normalized.providerCustomerId,
      providerPaymentMethodId: normalized.providerPaymentMethodId,
      amountMinor: normalized.amountMinor,
      currency: normalized.currency,
      paymentType: normalized.usage === "RECURRING" ? "Recurring" : "Unscheduled",
      initialProviderPaymentId: normalized.initialProviderPaymentId,
    })
    return projectRyftOffSessionResult({
      paymentId: payment.id,
      operationId: operation.id,
      session: discovered[0],
    })
  }
  if (operation.attemptCount > 0 || operation.status !== "RESERVED") {
    throw new StoredPaymentAuthorityError(
      "Ryft charge result is uncertain; discovery found no safe result and no second write was issued"
    )
  }

  const claimed = await db.paymentOperation.updateMany({
    where: { id: operation.id, status: "RESERVED", attemptCount: 0 },
    data: {
      status: "IN_PROGRESS",
      attemptCount: { increment: 1 },
      lastAttemptAt: new Date(),
    },
  })
  if (claimed.count !== 1) {
    throw new StoredPaymentAuthorityError(
      "Another worker owns this Ryft charge; no duplicate write was issued"
    )
  }

  try {
    const paymentType: RyftPaymentType =
      normalized.usage === "RECURRING" ? "Recurring" : "Unscheduled"
    const session = await client.paymentSessions.create(
      {
        amount: normalized.amountMinor,
        currency: normalized.currency.toUpperCase(),
        customerDetails: { id: normalized.providerCustomerId },
        paymentType,
        previousPayment: { id: normalized.initialProviderPaymentId },
        ...(normalized.rebillingDetail
          ? { rebillingDetail: normalized.rebillingDetail }
          : {}),
        metadata: {
          paymentId: payment.id,
          studioId: normalized.studioId,
          clientId: normalized.clientId,
          operation: normalized.operationKey.slice(0, 250),
        },
        attemptPayment: {
          paymentMethod: { id: normalized.providerPaymentMethodId },
        },
      },
      { accountId: normalized.accountScopeId }
    )
    assertOffSessionResponse({
      session,
      paymentId: payment.id,
      studioId: normalized.studioId,
      clientId: normalized.clientId,
      providerCustomerId: normalized.providerCustomerId,
      providerPaymentMethodId: normalized.providerPaymentMethodId,
      amountMinor: normalized.amountMinor,
      currency: normalized.currency,
      paymentType,
      initialProviderPaymentId: normalized.initialProviderPaymentId,
    })
    return projectRyftOffSessionResult({ paymentId: payment.id, operationId: operation.id, session })
  } catch (error) {
    const message = (error instanceof Error ? error.message : "Ryft charge failed").slice(0, 1_000)
    const status = Number(
      error && typeof error === "object" ? (error as { status?: unknown }).status : NaN
    )
    const definitive =
      Number.isInteger(status) && status >= 400 && status < 500 && ![408, 409, 429].includes(status)
    await db.$transaction(async (tx) => {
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
      if (!current || current.provider !== "RYFT") {
        throw new StoredPaymentAuthorityError(
          "Ryft off-session payment ownership changed after provider failure"
        )
      }
      if (!localRefundCommitted(current)) {
        await tx.payment.update({
          where: { id: current.id },
          data: {
            status: definitive ? "FAILED" : "PROCESSING",
            failureMessage: message,
          },
        })
      }
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: {
          status: definitive ? "TERMINAL_FAILED" : "RETRYABLE_FAILED",
          lastErrorMessage: message,
          completedAt: definitive ? new Date() : null,
        },
      })
    })
    throw error
  }
}
