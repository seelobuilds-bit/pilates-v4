import { NextRequest, NextResponse } from "next/server"
import { processAutomationJobById } from "@/lib/automation-jobs"
import { hasAutomationWorkerAccess } from "@/lib/automation-worker-auth"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const auth = hasAutomationWorkerAccess(request)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const { jobId } = await params
    const result = await processAutomationJobById(jobId)

    if (!result.handled) {
      return NextResponse.json({ ok: true, status: result.status }, { status: 200 })
    }

    if (result.status === "retry") {
      return NextResponse.json({ ok: false, status: result.status }, { status: 500 })
    }

    return NextResponse.json({ ok: true, status: result.status }, { status: 200 })
  } catch (error) {
    console.error("Automation job dispatch failed:", error)
    return NextResponse.json({ error: "Automation job dispatch failed" }, { status: 500 })
  }
}
