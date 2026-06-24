import { NextRequest, NextResponse } from "next/server"
import { processDueAutomationJobs } from "@/lib/automation-jobs"
import { hasAutomationWorkerAccess } from "@/lib/automation-worker-auth"
import { processDueClientMembershipRebilling } from "@/lib/client-booking-plans"

export async function POST(request: NextRequest) {
  const auth = hasAutomationWorkerAccess(request)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const body = await request.json().catch(() => null)
    const limit = Math.min(500, Math.max(1, Number(body?.limit || 100)))
    const [result, membershipRebilling] = await Promise.all([
      processDueAutomationJobs(limit),
      processDueClientMembershipRebilling(Math.min(100, limit)),
    ])

    return NextResponse.json({
      ok: true,
      ranAt: new Date().toISOString(),
      membershipRebilling,
      ...result,
    })
  } catch (error) {
    console.error("Automation worker failed:", error)
    return NextResponse.json({ error: "Automation worker failed" }, { status: 500 })
  }
}
