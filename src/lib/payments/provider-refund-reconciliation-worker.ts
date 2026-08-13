import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING,
  reconcileProviderNeutralRefundResult,
} from "@/lib/payment-refund-service"
import { getPaymentProviderExecutionResolver } from "./provider-platform-runtime"
import {
  isProviderRefundReconciliationOperationStatus,
  matchProviderReconciliationRefund,
  PROVIDER_REFUND_RECONCILABLE_OPERATION_STATUSES,
  type ProviderRefundReconciliationCandidate,
} from "./provider-refund-reconciliation"
import { readProviderRefundReconciliationResults } from "./provider-refund-reconciliation-read"
import type { ProviderRefundResult } from "./provider-types"
import {
  finalizeProviderBookingCancellationRefund,
} from "./provider-booking-refund-finalization"

const REFUND_RECONCILIATION_LEASE_MS = 45_000
const REFUND_RECONCILIATION_RETRY_MS = 15 * 60_000
const REFUND_RECONCILIATION_LOOKBACK_MS = 7 * 24 * 60 * 60_000

type CandidateRow = Awaited<ReturnType<typeof loadCandidates>>[number]

async function loadBookingFinalizationCandidates(
  limit: number,
  now: Date,
  refundId?: string
) {
  return db.paymentOperation.findMany({
    where: {
      ...(refundId ? { refundId } : {}),
      type: "CREATE_REFUND",
      status: "SUCCEEDED",
      lastErrorCode: PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING,
      nextRetryAt: { lte: now },
      refundId: { not: null },
      refund: {
        is: {
          source: "BOOKING_CANCELLATION",
          status: "SUCCEEDED",
          bookingId: { not: null },
          provider: { not: null },
          providerAccountId: { not: null },
          providerRefundId: { not: null },
        },
      },
    },
    select: { id: true, refundId: true },
    orderBy: [{ nextRetryAt: "asc" }, { id: "asc" }],
    take: limit,
  })
}

async function loadCandidates(limit: number, now: Date, refundId?: string) {
  const include = {
    providerAccount: {
      select: {
        id: true,
        provider: true,
        externalMerchantAccountId: true,
        studioId: true,
      },
    },
    refund: {
      include: {
        payment: {
          select: {
            id: true,
            providerTransactionId: true,
            locationId: true,
          },
        },
      },
    },
  } satisfies Prisma.PaymentOperationInclude
  return db.paymentOperation.findMany({
    where: {
      ...(refundId ? { refundId } : {}),
      type: "CREATE_REFUND",
      status: { in: [...PROVIDER_REFUND_RECONCILABLE_OPERATION_STATUSES] },
      refundId: { not: null },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      AND: [
        {
          OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
        },
        {
          OR: [
            {
              createdAt: {
                gte: new Date(now.getTime() - REFUND_RECONCILIATION_LOOKBACK_MS),
              },
            },
            { providerResourceId: { not: null } },
            { refund: { providerRefundId: { not: null } } },
          ],
        },
      ],
    },
    include,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit,
  })
}

function candidateIdentity(row: CandidateRow): ProviderRefundReconciliationCandidate {
  if (!row.refund) throw new Error("REFUND_RECONCILIATION_LEDGER_MISSING")
  const providerPaymentId = row.refund.payment.providerTransactionId
  if (!providerPaymentId) {
    throw new Error("REFUND_RECONCILIATION_PAYMENT_REFERENCE_MISSING")
  }
  return {
    operationId: row.id,
    refundAttemptId: row.refund.id,
    paymentId: row.refund.payment.id,
    provider: row.providerAccount.provider,
    accountScopeId: row.providerAccount.externalMerchantAccountId,
    providerPaymentId,
    amountMinor: row.refund.amountMinor,
    currency: row.refund.currency,
    idempotencyKey: row.idempotencyKey || row.refund.providerIdempotencyKey,
    providerRefundId:
      row.providerResourceId || row.refund.providerRefundId || null,
  }
}

async function claimCandidate(row: CandidateRow, workerId: string, now: Date) {
  const claimed = await db.paymentOperation.updateMany({
    where: {
      id: row.id,
      type: "CREATE_REFUND",
      status: { in: [...PROVIDER_REFUND_RECONCILABLE_OPERATION_STATUSES] },
      OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
    },
    data: {
      leaseOwner: workerId,
      leaseExpiresAt: new Date(now.getTime() + REFUND_RECONCILIATION_LEASE_MS),
    },
  })
  return claimed.count === 1
}

async function leaveForManualReview(input: {
  row: CandidateRow
  workerId: string
  now: Date
  code: string
  message: string
  providerResourceId?: string | null
}) {
  await db.$transaction(async (tx) => {
    await tx.paymentOperation.updateMany({
      where: {
        id: input.row.id,
        type: "CREATE_REFUND",
        status: { in: [...PROVIDER_REFUND_RECONCILABLE_OPERATION_STATUSES] },
        leaseOwner: input.workerId,
      },
      data: {
        providerResourceId: input.providerResourceId,
        leaseOwner: null,
        leaseExpiresAt: null,
        nextRetryAt: new Date(
          input.now.getTime() + REFUND_RECONCILIATION_RETRY_MS
        ),
        lastErrorCode: input.code,
        lastErrorMessage: input.message,
      },
    })
    if (input.row.refundId) {
      await tx.paymentRefund.updateMany({
        where: {
          id: input.row.refundId,
          status: { in: ["REQUESTING", "PENDING", "REQUIRES_ACTION"] },
        },
        data: {
          pendingReason: "provider_outcome_unknown_manual_review",
        },
      })
    }
  })
}

async function readProviderRefunds(input: {
  row: CandidateRow
  now: Date
}) {
  if (!input.row.refund) throw new Error("REFUND_RECONCILIATION_LEDGER_MISSING")
  if (!input.row.credentialVersionId) {
    throw new Error("REFUND_RECONCILIATION_CREDENTIAL_MISSING")
  }
  const execution = await getPaymentProviderExecutionResolver().resolve({
    providerAccountId: input.row.providerAccount.id,
    credentialVersionId: input.row.credentialVersionId,
    expectedStudioId: input.row.providerAccount.studioId,
    locationId: input.row.refund.payment.locationId,
    purpose: "RECONCILIATION",
    requiredCapability: "PAYMENT_RECONCILIATION",
  })
  const from = new Date(
    Math.max(
      input.row.createdAt.getTime() - 30 * 60_000,
      input.now.getTime() - REFUND_RECONCILIATION_LOOKBACK_MS
    )
  )
  const candidate = candidateIdentity(input.row)
  const read = await readProviderRefundReconciliationResults({
    adapter: execution.adapter,
    context: execution.context,
    providerPaymentId: candidate.providerPaymentId,
    providerRefundId: candidate.providerRefundId,
    refundAttemptId: candidate.refundAttemptId,
    idempotencyKey: candidate.idempotencyKey,
    from,
    to: input.now,
    limit: 100,
  })
  return [...read.results]
}

async function reconcileCandidate(input: {
  row: CandidateRow
  workerId: string
  now: Date
}) {
  const candidate = candidateIdentity(input.row)
  let results: ProviderRefundResult[]
  try {
    results = await readProviderRefunds(input)
  } catch (error) {
    console.error("Provider refund reconciliation read failed", {
      operationId: input.row.id,
      refundAttemptId: input.row.refundId,
      provider: input.row.providerAccount.provider,
      error:
        error instanceof Error
          ? { name: error.name, message: error.message }
          : { name: "UnknownError", message: "Unknown provider read failure" },
    })
    await leaveForManualReview({
      ...input,
      code: "PROVIDER_REFUND_RECONCILIATION_READ_FAILED",
      message:
        "The original merchant account and credential could not return the exact refund state or a safe reconciliation feed. No second refund was attempted; manual review is required.",
    })
    return "manual" as const
  }

  const match = matchProviderReconciliationRefund(candidate, results)
  if (match.kind !== "MATCH") {
    const code =
      match.kind === "IDENTITY_MISMATCH"
        ? "PROVIDER_REFUND_RECONCILIATION_IDENTITY_MISMATCH"
        : match.kind === "AMBIGUOUS"
          ? "PROVIDER_REFUND_RECONCILIATION_AMBIGUOUS"
          : "PROVIDER_REFUND_RECONCILIATION_NO_EXACT_MATCH"
    await leaveForManualReview({
      ...input,
      code,
      message:
        match.kind === "NO_MATCH"
          ? "No exact provider refund id, local refund-attempt id, or idempotency reference was found. No second refund was attempted; manual review is required."
          : "The provider refund could not be tied uniquely to the reserved local attempt. No second refund was attempted; manual review is required.",
      providerResourceId:
        match.kind === "IDENTITY_MISMATCH"
          ? match.providerRefundId
          : undefined,
    })
    console.error("Provider refund reconciliation identity check failed", {
      operationId: input.row.id,
      refundAttemptId: candidate.refundAttemptId,
      provider: candidate.provider,
      matchKind: match.kind,
      resultCount: results.length,
    })
    return "manual" as const
  }

  try {
    const result = await reconcileProviderNeutralRefundResult(
      candidate.refundAttemptId,
      match.result
    )
    if (result.attempt.status === "SUCCEEDED") {
      await finalizeProviderBookingCancellationRefund({
        paymentRefundId: result.attempt.id,
        now: input.now,
      })
    }
    return result.attempt.status === "SUCCEEDED"
      ? "succeeded" as const
      : "resolved" as const
  } catch (error) {
    // The provider/refund transaction may have committed before a downstream
    // entitlement finalizer failed. Never rewrite that terminal truth as
    // manual review; the finalizer has its own idempotent recovery path.
    const current = await db.paymentOperation.findUnique({
      where: { id: input.row.id },
      select: {
        status: true,
        lastErrorCode: true,
        refund: {
          select: {
            id: true,
            source: true,
            status: true,
            bookingId: true,
          },
        },
      },
    })
    if (current?.status === "SUCCEEDED") {
      const bookingCancellationNeedsFinalization = Boolean(
        current.refund?.source === "BOOKING_CANCELLATION" &&
          current.refund.status === "SUCCEEDED" &&
          current.refund.bookingId
      )
      if (!bookingCancellationNeedsFinalization) {
        return "succeeded" as const
      }
      if (
        current.lastErrorCode ===
        PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING
      ) {
        return "succeeded" as const
      }
      const recovered = await finalizeProviderBookingCancellationRefund({
        paymentRefundId: current.refund!.id,
        now: input.now,
      })
      if (
        recovered.kind === "FINALIZED" ||
        recovered.kind === "RETRY_SCHEDULED"
      ) {
        return "succeeded" as const
      }
      throw error
    }
    if (
      current &&
      !isProviderRefundReconciliationOperationStatus(current.status)
    ) {
      return "resolved" as const
    }
    console.error("Provider refund reconciliation apply failed", {
      operationId: input.row.id,
      refundAttemptId: candidate.refundAttemptId,
      provider: candidate.provider,
      error:
        error instanceof Error
          ? { name: error.name, message: error.message }
          : { name: "UnknownError", message: "Unknown reconciliation failure" },
    })
    await leaveForManualReview({
      ...input,
      code: "PROVIDER_REFUND_RECONCILIATION_APPLY_FAILED",
      message:
        "An exact provider refund was found but its immutable payment/account/amount identity could not be applied safely. Manual review is required.",
      providerResourceId: match.result.providerRefundId,
    })
    return "manual" as const
  }
}

export async function processProviderRefundReconciliation(input: {
  limit?: number
  workerId?: string
  now?: Date
  refundId?: string
} = {}) {
  const limit = Math.min(50, Math.max(1, Math.trunc(input.limit || 10)))
  const now = input.now || new Date()
  const workerId = input.workerId || `provider-refund-reconciliation:${process.pid}`
  const refundId = input.refundId?.trim() || undefined
  const finalizationCandidates = await loadBookingFinalizationCandidates(
    limit,
    now,
    refundId
  )
  let finalizationRetried = 0
  let finalizationPending = 0
  for (const candidate of finalizationCandidates) {
    if (!candidate.refundId) continue
    try {
      const result = await finalizeProviderBookingCancellationRefund({
        paymentRefundId: candidate.refundId,
        now,
      })
      if (result.kind === "RETRY_SCHEDULED") finalizationPending += 1
      else finalizationRetried += 1
    } catch {
      finalizationPending += 1
    }
  }
  const remaining = Math.max(0, limit - finalizationCandidates.length)
  const selected = remaining
    ? await loadCandidates(remaining, now, refundId)
    : []
  const claimed: CandidateRow[] = []
  for (const row of selected) {
    if (await claimCandidate(row, workerId, now)) claimed.push(row)
  }

  const summary = {
    selected: selected.length,
    claimed: claimed.length,
    finalizationSelected: finalizationCandidates.length,
    finalizationRetried,
    finalizationPending,
    resolved: 0,
    succeeded: 0,
    manual: 0,
  }
  for (const row of claimed) {
    const outcome = await reconcileCandidate({ row, workerId, now })
    if (outcome === "succeeded") summary.succeeded += 1
    else if (outcome === "resolved") summary.resolved += 1
    else summary.manual += 1
  }
  return summary
}
