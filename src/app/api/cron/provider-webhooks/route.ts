import { NextRequest } from "next/server"
import { getSession } from "@/lib/session"
import { privateJson } from "@/lib/private-api-response"
import { processProviderWebhookInbox } from "@/lib/payments/provider-webhook-worker"
import { processProviderPaymentReconciliation } from "@/lib/payments/provider-reconciliation-worker"
import { processProviderRefundReconciliation } from "@/lib/payments/provider-refund-reconciliation-worker"
import { providerPaymentInfrastructureEnabled } from "@/lib/payments/provider-infrastructure-rollout"
import { expireStaleProviderCheckoutOperations } from "@/lib/payments/payment-operation-service"

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const authorized =
    Boolean(process.env.CRON_SECRET) &&
    request.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`
  if (!authorized) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return privateJson({ error: "Unauthorized" }, { status: 401 })
    }
  }
  if (!providerPaymentInfrastructureEnabled()) {
    return privateJson({
      ok: true,
      skipped: true,
      reason: "PAYMENT_PROVIDER_INFRASTRUCTURE_DISABLED",
      ranAt: new Date().toISOString(),
    })
  }
  const requestedEventIds = request.nextUrl.searchParams.getAll("eventId")
  const requestedRefundIds = request.nextUrl.searchParams.getAll("refundId")
  if (
    requestedEventIds.length > 25 ||
    requestedEventIds.some((id) => !/^[a-z0-9]{20,32}$/i.test(id)) ||
    requestedRefundIds.length > 1 ||
    requestedRefundIds.some((id) => !/^[a-z0-9]{20,32}$/i.test(id)) ||
    (requestedEventIds.length > 0 && requestedRefundIds.length > 0)
  ) {
    return privateJson(
      { error: "Invalid targeted provider recovery selection" },
      { status: 400 }
    )
  }
  if (requestedRefundIds.length > 0) {
    const refundReconciliation = await processProviderRefundReconciliation({
      limit: 1,
      refundId: requestedRefundIds[0],
    })
    return privateJson({
      ok: true,
      targeted: true,
      refundReconciliation,
      ranAt: new Date().toISOString(),
    })
  }
  const requested = Number(request.nextUrl.searchParams.get("limit"))
  const webhookLimit =
    Number.isSafeInteger(requested) && requested > 0
      ? Math.min(5, requested)
      : 5
  const webhooks = await processProviderWebhookInbox({
    limit: webhookLimit,
    eventIds: requestedEventIds.length > 0 ? requestedEventIds : undefined,
  })
  if (requestedEventIds.length > 0) {
    return privateJson({
      ok: true,
      targeted: true,
      webhooks,
      ranAt: new Date().toISOString(),
    })
  }
  const requestedReconciliation = Number(
    request.nextUrl.searchParams.get("reconciliationLimit")
  )
  const reconciliationLimit =
    Number.isSafeInteger(requestedReconciliation) &&
    requestedReconciliation > 0
      ? Math.min(2, requestedReconciliation)
      : 2
  const [reconciliation, refundReconciliation, expiredCheckouts] = await Promise.all([
    processProviderPaymentReconciliation({ limit: reconciliationLimit }),
    processProviderRefundReconciliation({ limit: reconciliationLimit }),
    expireStaleProviderCheckoutOperations({ limit: 50 }),
  ])
  return privateJson({
    ok: true,
    webhooks,
    reconciliation,
    refundReconciliation,
    expiredCheckouts,
    ranAt: new Date().toISOString(),
  })
}
