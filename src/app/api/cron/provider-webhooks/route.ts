import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { processProviderWebhookInbox } from "@/lib/payments/provider-webhook-worker"
import { processProviderPaymentReconciliation } from "@/lib/payments/provider-reconciliation-worker"
import { processProviderRefundReconciliation } from "@/lib/payments/provider-refund-reconciliation-worker"
import { providerPaymentInfrastructureEnabled } from "@/lib/payments/provider-infrastructure-rollout"

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const authorized =
    Boolean(process.env.CRON_SECRET) &&
    request.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`
  if (!authorized) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }
  if (!providerPaymentInfrastructureEnabled()) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: "PAYMENT_PROVIDER_INFRASTRUCTURE_DISABLED",
      ranAt: new Date().toISOString(),
    })
  }
  const requested = Number(request.nextUrl.searchParams.get("limit"))
  const webhooks = await processProviderWebhookInbox({
    limit: Number.isSafeInteger(requested) && requested > 0 ? requested : 25,
  })
  const requestedReconciliation = Number(
    request.nextUrl.searchParams.get("reconciliationLimit")
  )
  const reconciliationLimit =
    Number.isSafeInteger(requestedReconciliation) &&
    requestedReconciliation > 0
      ? requestedReconciliation
      : 10
  const [reconciliation, refundReconciliation] = await Promise.all([
    processProviderPaymentReconciliation({ limit: reconciliationLimit }),
    processProviderRefundReconciliation({ limit: reconciliationLimit }),
  ])
  return NextResponse.json({
    ok: true,
    webhooks,
    reconciliation,
    refundReconciliation,
    ranAt: new Date().toISOString(),
  })
}
