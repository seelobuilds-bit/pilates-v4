import { NextRequest, NextResponse } from "next/server"
import { processDueAutomationJobs } from "@/lib/automation-jobs"
import { hasAutomationWorkerAccess } from "@/lib/automation-worker-auth"
import { processDueClientMembershipRebilling } from "@/lib/client-booking-plans"
import { isRyftEnabled } from "@/lib/ryft/config"
import { processRyftWebhookBatch } from "@/lib/ryft-webhook-store"
import { processDueRyftVaultRebilling } from "@/lib/vault-ryft-rebilling"

export async function POST(request: NextRequest) {
  const auth = hasAutomationWorkerAccess(request)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const body = await request.json().catch(() => null)
    const limit = Math.min(500, Math.max(1, Number(body?.limit || 100)))
    const webhookLimit = Math.min(50, limit)
    const [result, membershipRebilling, vaultRebilling, ryftWebhooks] = await Promise.all([
      processDueAutomationJobs(limit),
      processDueClientMembershipRebilling(Math.min(100, limit)),
      processDueRyftVaultRebilling(Math.min(100, limit)),
      isRyftEnabled()
        ? processRyftWebhookBatch({ limit: webhookLimit })
        : Promise.resolve({
            skipped: true as const,
            reason: "RYFT_DISABLED" as const,
            claimed: 0,
            processed: 0,
            ignored: 0,
            retryableFailed: 0,
            deadLettered: 0,
          }),
    ])

    return NextResponse.json({
      ok: true,
      ranAt: new Date().toISOString(),
      membershipRebilling,
      vaultRebilling,
      ryftWebhooks,
      ...result,
    })
  } catch (error) {
    console.error("Automation worker failed:", error)
    return NextResponse.json({ error: "Automation worker failed" }, { status: 500 })
  }
}
