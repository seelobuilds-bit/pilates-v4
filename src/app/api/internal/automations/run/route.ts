import { NextRequest, NextResponse } from "next/server"
import { processDueAutomationJobs } from "@/lib/automation-jobs"

export async function POST(request: NextRequest) {
  const secret = process.env.AUTOMATION_WORKER_SECRET
  if (!secret) {
    return NextResponse.json({ error: "AUTOMATION_WORKER_SECRET is not configured" }, { status: 500 })
  }

  const incoming = request.headers.get("x-automation-secret")
  if (incoming !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json().catch(() => null)
    const limit = Math.min(500, Math.max(1, Number(body?.limit || 100)))
    const result = await processDueAutomationJobs(limit)

    return NextResponse.json({
      ok: true,
      ranAt: new Date().toISOString(),
      ...result,
    })
  } catch (error) {
    console.error("Automation worker failed:", error)
    return NextResponse.json({ error: "Automation worker failed" }, { status: 500 })
  }
}
