import type { PaymentProviderAdapter } from "./provider-adapter"
import type {
  ProviderExecutionContext,
  ProviderRefundResult,
} from "./provider-types"

export const DEFAULT_PROVIDER_REFUND_RECONCILIATION_PAGES = 3

export type ProviderRefundReconciliationRead = Readonly<{
  strategy: "EXACT" | "PAYMENT" | "LISTING"
  results: readonly ProviderRefundResult[]
}>

/**
 * Read provider refund state without ever issuing another refund write.
 *
 * Once a provider refund id has been persisted, its exact endpoint is the
 * authoritative first choice. A failed exact read is deliberately surfaced
 * to the worker for retry/manual review; it is not hidden by a listing query.
 * If the create response was lost, a read scoped to the exact parent payment is
 * preferred over the provider's broad account feed. The caller must still apply
 * immutable identity matching to every returned result.
 */
export async function readProviderRefundReconciliationResults(input: {
  adapter: PaymentProviderAdapter
  context: ProviderExecutionContext
  providerPaymentId: string
  providerRefundId: string | null
  refundAttemptId: string
  idempotencyKey: string | null
  from: Date
  to: Date
  limit?: number
  maxPages?: number
}): Promise<ProviderRefundReconciliationRead> {
  if (input.providerRefundId && input.adapter.retrieveRefund) {
    const result = await input.adapter.retrieveRefund(input.context, {
      providerPaymentId: input.providerPaymentId,
      providerRefundId: input.providerRefundId,
    })
    return { strategy: "EXACT", results: [result] }
  }

  if (input.adapter.listPaymentRefunds) {
    const results = await input.adapter.listPaymentRefunds(
      input.context,
      input.providerPaymentId,
      {
        refundAttemptId: input.refundAttemptId,
        idempotencyKey: input.idempotencyKey,
      }
    )
    return { strategy: "PAYMENT", results }
  }

  if (!input.adapter.reconcile) {
    throw new Error("PROVIDER_REFUND_RECONCILIATION_READ_UNAVAILABLE")
  }

  const results: ProviderRefundResult[] = []
  const seenCursors = new Set<string>()
  const maxPages = Math.min(
    100,
    Math.max(
      1,
      Math.trunc(
        input.maxPages || DEFAULT_PROVIDER_REFUND_RECONCILIATION_PAGES
      )
    )
  )
  let cursor: string | null = null
  for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
    const page = await input.adapter.reconcile(input.context, {
      from: input.from,
      to: input.to,
      cursor,
      limit: Math.min(100, Math.max(1, Math.trunc(input.limit || 100))),
    })
    results.push(...page.refunds)
    if (!page.nextCursor || seenCursors.has(page.nextCursor)) break
    seenCursors.add(page.nextCursor)
    cursor = page.nextCursor
  }
  return { strategy: "LISTING", results }
}
