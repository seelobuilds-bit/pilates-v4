import type { PaymentOperationStatus, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { assertHostedCheckoutUrl } from "./checkout-contract"
import { recordProviderPaymentOperationOutcome } from "./payment-operation-service"
import { parseProviderCheckoutRequestMetadata } from "./provider-checkout-service"
import { getPaymentProviderExecutionResolver } from "./provider-platform-runtime"
import {
  matchProviderReconciliationPayment,
  paymentOperationStatusFromProviderResult,
  providerPaymentResultIdentityMatches,
  type ProviderReconciliationCandidate,
} from "./provider-reconciliation-matching"
import { providerHostedOrigins } from "./provider-hosted-origins"
import {
  PROVIDER_SETTLEMENT_RETRY_DELAY_MS,
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
  providerOperationNeedsDurableTerminalSettlement,
  providerSettlementRetryAt,
  settleTerminalProviderCheckoutDurably,
} from "./provider-settlement-retry"
import { type ProviderPaymentResult } from "./provider-types"

const RECONCILIATION_LEASE_MS = 45_000
const RECONCILIATION_RETRY_MS = PROVIDER_SETTLEMENT_RETRY_DELAY_MS
const AUTOMATIC_LOOKBACK_MS = 7 * 24 * 60 * 60_000
const MAX_RECONCILIATION_PAGES = 3
export const PROVIDER_RECONCILIATION_MAX_PROCESSING_CHECKS = Math.ceil(
  AUTOMATIC_LOOKBACK_MS / RECONCILIATION_RETRY_MS
)
const PROCESSING_MANUAL_REVIEW_CODE =
  "PROVIDER_RECONCILIATION_PROCESSING_MANUAL_REVIEW"
const STALE_IN_PROGRESS_RECONCILIATION_CODE =
  "PROVIDER_WRITE_PERSISTENCE_OUTCOME_UNKNOWN"

type CandidateRow = Awaited<ReturnType<typeof loadCandidates>>[number]

export function planProviderProcessingReconciliation(input: {
  previousChecks: unknown
  now: Date
  maxChecks?: number
}) {
  const previousChecks =
    Number.isSafeInteger(input.previousChecks) && Number(input.previousChecks) >= 0
      ? Number(input.previousChecks)
      : 0
  const maxChecks = Math.max(
    1,
    Math.trunc(
      input.maxChecks ?? PROVIDER_RECONCILIATION_MAX_PROCESSING_CHECKS
    )
  )
  const checkCount = previousChecks + 1
  const manualReview = checkCount >= maxChecks
  return {
    checkCount,
    manualReview,
    nextRetryAt: manualReview
      ? null
      : new Date(input.now.getTime() + RECONCILIATION_RETRY_MS),
  }
}

function jsonObject(value: unknown): Prisma.InputJsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Prisma.InputJsonObject) }
    : {}
}

function candidateIdentity(row: CandidateRow): ProviderReconciliationCandidate {
  const amountMinor = row.amountMinor ?? row.payment!.amountMinor ?? row.payment!.amount
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new Error("RECONCILIATION_AMOUNT_INVALID")
  }
  return {
    operationId: row.id,
    paymentId: row.payment!.id,
    provider: row.providerAccount.provider,
    accountScopeId: row.providerAccount.externalMerchantAccountId,
    amountMinor,
    currency: row.currency || row.payment!.currency,
    idempotencyKey: row.idempotencyKey,
    providerResourceId: row.providerResourceId,
    providerSessionId: row.payment!.providerSessionId,
    providerTransactionId: row.payment!.providerTransactionId,
    providerChargeId: row.payment!.providerChargeId,
  }
}

function preferredRetrievalId(candidate: ProviderReconciliationCandidate) {
  return (
    candidate.providerResourceId ||
    candidate.providerTransactionId ||
    candidate.providerSessionId
  )
}

async function loadCandidates(
  limit: number,
  now: Date,
  operationId?: string
) {
  const include = {
    providerAccount: {
      select: {
        id: true,
        provider: true,
        externalMerchantAccountId: true,
        studioId: true,
        environment: true,
      },
    },
    payment: {
      select: {
        id: true,
        amount: true,
        amountMinor: true,
        currency: true,
        locationId: true,
        providerSessionId: true,
        providerTransactionId: true,
        providerChargeId: true,
      },
    },
  } satisfies Prisma.PaymentOperationInclude
  const unresolved = await db.paymentOperation.findMany({
    where: {
      ...(operationId ? { id: operationId } : {}),
      // An expired IN_PROGRESS lease can mean that the provider accepted the
      // write but both the normal outcome write and its fallback write failed.
      // Treat it as unknown and read the provider; never issue the write again.
      status: { in: ["OUTCOME_UNKNOWN", "IN_PROGRESS"] },
      type: { in: ["CREATE_PAYMENT", "CONFIRM_PAYMENT", "CHARGE_SAVED_METHOD"] },
      paymentId: { not: null },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      AND: [
        {
          OR: [
            { lastErrorCode: null },
            { lastErrorCode: { not: PROCESSING_MANUAL_REVIEW_CODE } },
          ],
        },
        {
          OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
        },
        {
          OR: [
            { status: "IN_PROGRESS" },
            { createdAt: { gte: new Date(now.getTime() - AUTOMATIC_LOOKBACK_MS) } },
            { providerResourceId: { not: null } },
            { payment: { providerTransactionId: { not: null } } },
            { payment: { providerSessionId: { not: null } } },
          ],
        },
      ],
    },
    include,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit,
  })
  if (unresolved.length >= limit) return unresolved
  const settlementRetries = await db.paymentOperation.findMany({
    where: {
      ...(operationId ? { id: operationId } : {}),
      status: { in: ["SUCCEEDED", "TERMINAL_FAILED", "CANCELED"] },
      type: { in: ["CREATE_PAYMENT", "CONFIRM_PAYMENT", "CHARGE_SAVED_METHOD"] },
      paymentId: { not: null },
      lastErrorCode: PROVIDER_SETTLEMENT_RETRY_REQUIRED,
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      AND: [
        {
          OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
        },
      ],
    },
    include,
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit - unresolved.length,
  })
  return unresolved.concat(settlementRetries)
}

async function claimCandidate(row: CandidateRow, workerId: string, now: Date) {
  return db.$transaction(async (tx) => {
    const staleProviderWrite = row.status === "IN_PROGRESS"
    const claimed = await tx.paymentOperation.updateMany({
      where: {
        id: row.id,
        status: row.status,
        ...(row.status === "OUTCOME_UNKNOWN" || staleProviderWrite
          ? {}
          : { lastErrorCode: PROVIDER_SETTLEMENT_RETRY_REQUIRED }),
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
      },
      data: {
        status: staleProviderWrite ? "OUTCOME_UNKNOWN" : row.status,
        leaseOwner: workerId,
        leaseExpiresAt: new Date(now.getTime() + RECONCILIATION_LEASE_MS),
        ...(staleProviderWrite
          ? {
              lastErrorCode: STALE_IN_PROGRESS_RECONCILIATION_CODE,
              lastErrorMessage:
                "The provider write lease expired before its result was stored. The original write will be reconciled without another provider call.",
            }
          : {}),
      },
    })
    if (claimed.count !== 1) return null
    if (staleProviderWrite) {
      await tx.paymentOperationAttempt.updateMany({
        where: { operationId: row.id, status: "IN_PROGRESS" },
        data: {
          status: "OUTCOME_UNKNOWN",
          completedAt: now,
          errorCode: STALE_IN_PROGRESS_RECONCILIATION_CODE,
          errorMessage:
            "The provider write lease expired before its result was stored.",
        },
      })
    }
    return tx.paymentOperation.findUnique({
      where: { id: row.id },
      include: {
        providerAccount: {
          select: {
            id: true,
            provider: true,
            externalMerchantAccountId: true,
            studioId: true,
            environment: true,
          },
        },
        payment: {
          select: {
            id: true,
            amount: true,
            amountMinor: true,
            currency: true,
            locationId: true,
            providerSessionId: true,
            providerTransactionId: true,
            providerChargeId: true,
          },
        },
      },
    })
  })
}

async function settleWithDurableRetry(input: {
  row: CandidateRow
  workerId: string
  now: Date
}) {
  const operation = await db.paymentOperation.findUnique({
    where: { id: input.row.id },
    select: { id: true, type: true, status: true, requestMetadata: true },
  })
  if (!operation) throw new Error("RECONCILIATION_OPERATION_MISSING")
  try {
    await settleTerminalProviderCheckoutDurably({
      operation,
      now: input.now,
    })
    // Release only this worker's claim. Do not overwrite local dunning fields
    // that a failed recurring settlement may just have scheduled.
    await db.paymentOperation.updateMany({
      where: {
        id: operation.id,
        status: operation.status,
        leaseOwner: input.workerId,
      },
      data: {
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    })
    return true
  } catch {
    return false
  }
}

async function leaveForManualReview(input: {
  operationId: string
  workerId: string
  now: Date
  code: string
  message: string
  providerResourceId?: string | null
}) {
  await db.paymentOperation.updateMany({
    where: {
      id: input.operationId,
      status: "OUTCOME_UNKNOWN",
      leaseOwner: input.workerId,
    },
    data: {
      providerResourceId: input.providerResourceId,
      leaseOwner: null,
      leaseExpiresAt: null,
      nextRetryAt: new Date(input.now.getTime() + RECONCILIATION_RETRY_MS),
      lastErrorCode: input.code,
      lastErrorMessage: input.message,
    },
  })
}

function approvedActionMetadata(input: {
  row: CandidateRow
  result: ProviderPaymentResult
}) {
  if (!input.result.requiresActionUrl) return null
  const request = parseProviderCheckoutRequestMetadata(input.row.requestMetadata)
  if (!request) return null
  try {
    const hostedUrl = assertHostedCheckoutUrl({
      provider: input.row.providerAccount.provider,
      url: input.result.requiresActionUrl,
      allowedOrigins: providerHostedOrigins({
        provider: input.row.providerAccount.provider,
        environment: input.row.providerAccount.environment,
      }),
    })
    return {
      ...jsonObject(input.row.responseMetadata),
      version: 1,
      provider: input.row.providerAccount.provider,
      purpose: request.purpose,
      hostedUrl,
      expiresAt: null,
    } satisfies Prisma.InputJsonObject
  } catch {
    return null
  }
}

async function applyResult(input: {
  row: CandidateRow
  workerId: string
  now: Date
  result: ProviderPaymentResult
}) {
  const candidate = candidateIdentity(input.row)
  if (!providerPaymentResultIdentityMatches(candidate, input.result)) {
    await leaveForManualReview({
      operationId: input.row.id,
      workerId: input.workerId,
      now: input.now,
      code: "PROVIDER_RECONCILIATION_IDENTITY_MISMATCH",
      message:
        "The provider result did not match the pinned account, amount, or currency. Manual review is required.",
      providerResourceId: input.result.providerPaymentId,
    })
    return "manual" as const
  }

  if (input.result.status === "PROCESSING") {
    const currentMetadata = jsonObject(input.row.responseMetadata)
    const processing = planProviderProcessingReconciliation({
      previousChecks: currentMetadata.reconciliationProcessingChecks,
      now: input.now,
    })
    await recordProviderPaymentOperationOutcome({
      operationId: input.row.id,
      // A canonical read that is still processing remains unresolved. Moving
      // it to IN_PROGRESS would remove it from this worker and strand it.
      status: "OUTCOME_UNKNOWN",
      providerResourceId: input.result.providerPaymentId,
      providerTransactionId: input.result.providerPaymentId,
      providerChargeId: input.result.providerChargeId || null,
      errorCode: processing.manualReview
        ? PROCESSING_MANUAL_REVIEW_CODE
        : "PROVIDER_RECONCILIATION_STILL_PROCESSING",
      errorMessage: processing.manualReview
        ? "The provider payment is still processing after the bounded automatic reconciliation window. Manual review is required; no new payment was created."
        : "The original provider payment is still processing and will be checked again without creating a new payment.",
      responseMetadata: {
        ...currentMetadata,
        providerStatus: input.result.status,
        receiptUrl: input.result.receiptUrl || null,
        reconciliationProcessingChecks: processing.checkCount,
        reconciliationProcessingLastCheckedAt: input.now.toISOString(),
        reconciliationProcessingManualReview: processing.manualReview,
      },
      nextRetryAt: processing.nextRetryAt,
    })
    return processing.manualReview ? "manual" as const : "processing" as const
  }

  const status: PaymentOperationStatus =
    paymentOperationStatusFromProviderResult(input.result)
  const needsDurableCheckoutSettlement =
    providerOperationNeedsDurableTerminalSettlement({
      type: input.row.type,
      status,
    })
  let responseMetadata: Prisma.InputJsonValue = {
    ...jsonObject(input.row.responseMetadata),
    providerStatus: input.result.status,
    providerFailureCode: input.result.failureCode || null,
    providerFailureMessage: input.result.failureMessage || null,
    receiptUrl: input.result.receiptUrl || null,
    customerId: input.result.customerId || null,
    paymentMethodId: input.result.paymentMethodId || null,
    mandateId: input.result.mandateId || null,
    reconciledAt: input.now.toISOString(),
  }
  if (status === "REQUIRES_ACTION") {
    const actionMetadata = approvedActionMetadata(input)
    if (!actionMetadata) {
      await leaveForManualReview({
        operationId: input.row.id,
        workerId: input.workerId,
        now: input.now,
        code: "PROVIDER_RECONCILIATION_ACTION_REQUIRED",
        message:
          "The provider found an unfinished payment, but no approved checkout link is available. Manual review is required.",
        providerResourceId: input.result.providerPaymentId,
      })
      return "manual" as const
    }
    responseMetadata = {
      ...actionMetadata,
      providerStatus: input.result.status,
      reconciledAt: input.now.toISOString(),
    }
  }

  await recordProviderPaymentOperationOutcome({
    operationId: input.row.id,
    status,
    providerResourceId: input.result.providerPaymentId,
    providerTransactionId: input.result.providerPaymentId,
    providerChargeId: input.result.providerChargeId || null,
    errorCode: needsDurableCheckoutSettlement
      ? PROVIDER_SETTLEMENT_RETRY_REQUIRED
      : input.result.failureCode || null,
    errorMessage: needsDurableCheckoutSettlement
      ? input.result.failureMessage ||
        "The provider outcome is terminal and local entitlement or order settlement is pending."
      : input.result.failureMessage || null,
    responseMetadata,
    nextRetryAt: needsDurableCheckoutSettlement
      ? providerSettlementRetryAt(input.now)
      : null,
  })
  if (status === "SUCCEEDED" || status === "TERMINAL_FAILED" || status === "CANCELED") {
    const settled = await settleWithDurableRetry({
      row: input.row,
      workerId: input.workerId,
      now: input.now,
    })
    if (!settled) return "manual" as const
  }
  return status === "SUCCEEDED" ? "succeeded" as const : "resolved" as const
}

async function reconcileByKnownReference(input: {
  row: CandidateRow
  workerId: string
  now: Date
}) {
  const candidate = candidateIdentity(input.row)
  const retrievalId = preferredRetrievalId(candidate)
  if (!retrievalId) return null
  try {
    const execution = await getPaymentProviderExecutionResolver().resolve({
      providerAccountId: input.row.providerAccount.id,
      credentialVersionId: input.row.credentialVersionId,
      expectedStudioId: input.row.providerAccount.studioId,
      locationId: input.row.payment!.locationId,
      purpose: "RECONCILIATION",
      requiredCapability: "PAYMENTS",
    })
    if (!execution.adapter.retrievePayment) throw new Error("unavailable")
    const result = await execution.adapter.retrievePayment(
      execution.context,
      retrievalId
    )
    return applyResult({ ...input, result })
  } catch {
    await leaveForManualReview({
      operationId: input.row.id,
      workerId: input.workerId,
      now: input.now,
      code: "PROVIDER_RECONCILIATION_READ_FAILED",
      message:
        "The pinned provider payment could not be read safely. It remains in manual review and will be checked again.",
    })
    return "manual" as const
  }
}

async function reconcileByListing(input: {
  rows: CandidateRow[]
  workerId: string
  now: Date
}) {
  if (input.rows.length === 0) {
    return { resolved: 0, succeeded: 0, processing: 0, manual: 0 }
  }
  const first = input.rows[0]!
  let results: ProviderPaymentResult[] = []
  try {
    const execution = await getPaymentProviderExecutionResolver().resolve({
      providerAccountId: first.providerAccount.id,
      credentialVersionId: first.credentialVersionId,
      expectedStudioId: first.providerAccount.studioId,
      locationId: first.payment!.locationId,
      purpose: "RECONCILIATION",
      requiredCapability: "PAYMENT_RECONCILIATION",
    })
    if (!execution.adapter.reconcile) throw new Error("unavailable")
    const oldest = Math.min(...input.rows.map((row) => row.createdAt.getTime()))
    const from = new Date(Math.max(oldest - 30 * 60_000, input.now.getTime() - AUTOMATIC_LOOKBACK_MS))
    let cursor: string | null = null
    const seenCursors = new Set<string>()
    for (let pageNumber = 0; pageNumber < MAX_RECONCILIATION_PAGES; pageNumber += 1) {
      const page = await execution.adapter.reconcile(execution.context, {
        from,
        to: input.now,
        cursor,
        limit: 100,
      })
      results = results.concat(page.payments)
      const nextCursor = page.nextCursor
      if (!nextCursor) break
      if (nextCursor === cursor || seenCursors.has(nextCursor)) {
        throw new Error("Provider reconciliation returned a repeated cursor")
      }
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
  } catch {
    for (const row of input.rows) {
      await leaveForManualReview({
        operationId: row.id,
        workerId: input.workerId,
        now: input.now,
        code: "PROVIDER_RECONCILIATION_LIST_FAILED",
        message:
          "The provider reconciliation feed could not be read safely. The payment remains in manual review.",
      })
    }
    return {
      resolved: 0,
      succeeded: 0,
      processing: 0,
      manual: input.rows.length,
    }
  }

  const matches = input.rows.map((row) => ({
    row,
    match: matchProviderReconciliationPayment(candidateIdentity(row), results),
  }))
  const assignedCounts = new Map<string, number>()
  for (const entry of matches) {
    if (entry.match.kind === "MATCH") {
      assignedCounts.set(
        entry.match.result.providerPaymentId,
        (assignedCounts.get(entry.match.result.providerPaymentId) || 0) + 1
      )
    }
  }
  const summary = { resolved: 0, succeeded: 0, processing: 0, manual: 0 }
  for (const entry of matches) {
    if (
      entry.match.kind !== "MATCH" ||
      (assignedCounts.get(entry.match.result.providerPaymentId) || 0) !== 1
    ) {
      const code =
        entry.match.kind === "IDENTITY_MISMATCH"
          ? "PROVIDER_RECONCILIATION_IDENTITY_MISMATCH"
          : entry.match.kind === "AMBIGUOUS" || entry.match.kind === "MATCH"
            ? "PROVIDER_RECONCILIATION_AMBIGUOUS"
            : "PROVIDER_RECONCILIATION_NO_EXACT_MATCH"
      await leaveForManualReview({
        operationId: entry.row.id,
        workerId: input.workerId,
        now: input.now,
        code,
        message:
          code === "PROVIDER_RECONCILIATION_NO_EXACT_MATCH"
            ? "No exact provider reference was found. The payment remains in manual review."
            : "Provider reconciliation was not uniquely identifiable. Manual review is required.",
      })
      summary.manual += 1
      continue
    }
    const outcome = await applyResult({
      row: entry.row,
      workerId: input.workerId,
      now: input.now,
      result: entry.match.result,
    })
    if (outcome === "succeeded") summary.succeeded += 1
    else if (outcome === "processing") summary.processing += 1
    else if (outcome === "manual") summary.manual += 1
    else summary.resolved += 1
  }
  return summary
}

export async function processProviderPaymentReconciliation(input: {
  limit?: number
  workerId?: string
  now?: Date
  operationId?: string
} = {}) {
  const limit = Math.min(50, Math.max(1, Math.trunc(input.limit || 10)))
  const now = input.now || new Date()
  const workerId = input.workerId || `provider-reconciliation:${process.pid}`
  const operationId = input.operationId?.trim() || undefined
  const selected = await loadCandidates(limit, now, operationId)
  const claimed: CandidateRow[] = []
  for (const row of selected) {
    const claim = await claimCandidate(row, workerId, now)
    if (claim) claimed.push(claim)
  }

  const summary = {
    selected: selected.length,
    claimed: claimed.length,
    resolved: 0,
    succeeded: 0,
    processing: 0,
    manual: 0,
  }
  const listGroups = new Map<string, CandidateRow[]>()
  for (const row of claimed) {
    if (row.status !== "OUTCOME_UNKNOWN") {
      const settled = await settleWithDurableRetry({ row, workerId, now })
      if (settled) summary.resolved += 1
      else summary.manual += 1
      continue
    }
    if (preferredRetrievalId(candidateIdentity(row))) {
      const outcome = await reconcileByKnownReference({ row, workerId, now })
      if (outcome === "succeeded") summary.succeeded += 1
      else if (outcome === "processing") summary.processing += 1
      else if (outcome === "manual") summary.manual += 1
      else if (outcome) summary.resolved += 1
      continue
    }
    const key = `${row.providerAccount.id}:${row.credentialVersionId || "active"}`
    const group = listGroups.get(key) || []
    group.push(row)
    listGroups.set(key, group)
  }
  for (const rows of listGroups.values()) {
    const result = await reconcileByListing({ rows, workerId, now })
    summary.resolved += result.resolved
    summary.succeeded += result.succeeded
    summary.processing += result.processing
    summary.manual += result.manual
  }
  return summary
}
