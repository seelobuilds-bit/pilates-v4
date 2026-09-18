import { NextRequest, NextResponse } from "next/server"
import { AUTOMATION_SYNC_WORKER_BUDGET_MS, syncAutomationJobsForAutomation } from "@/lib/automation-jobs"
import { hasAutomationWorkerAccess } from "@/lib/automation-worker-auth"

export const maxDuration = 300

// Background continuation of a whole-client-list scan. The switch-on request
// does what it can in its own time and hands the rest here with a cursor; a run
// that also runs out of time hands on again from where it stopped.
export async function POST(request: NextRequest) {
  const auth = hasAutomationWorkerAccess(request)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const body = await request.json().catch(() => null)
    const automationId = typeof body?.automationId === "string" ? body.automationId.trim() : ""
    const cursor = typeof body?.cursor === "string" && body.cursor.trim() ? body.cursor.trim() : null
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(automationId) || (cursor && !/^[A-Za-z0-9_-]{1,128}$/.test(cursor))) {
      return NextResponse.json({ error: "automationId or cursor is invalid" }, { status: 400 })
    }

    const scheduled = await syncAutomationJobsForAutomation(automationId, {
      cursor,
      budgetMs: AUTOMATION_SYNC_WORKER_BUDGET_MS,
    })
    return NextResponse.json({ ok: true, scheduled })
  } catch (error) {
    // A 500 makes QStash retry this same hand-off; every write in a scan is
    // safe to repeat.
    console.error("Automation sync hand-off failed:", error)
    return NextResponse.json({ error: "Automation sync failed" }, { status: 500 })
  }
}
