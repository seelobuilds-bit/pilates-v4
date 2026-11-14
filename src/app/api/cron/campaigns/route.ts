import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { callInternalWorker } from "@/lib/internal-worker-call"

export const maxDuration = 60

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return false
  return request.headers.get("authorization") === `Bearer ${cronSecret}`
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  const workerSecret = process.env.AUTOMATION_WORKER_SECRET
  if (!workerSecret) {
    return NextResponse.json({ error: "AUTOMATION_WORKER_SECRET is not configured" }, { status: 500 })
  }

  try {
    // Same public-address call as the automations cron (see internal-worker-call.ts).
    const result = await callInternalWorker({
      requestOrigin: request.nextUrl.origin,
      path: "/api/internal/campaigns/run",
      workerSecret,
    })
    if (!result.ok) {
      console.error("Campaign delivery cron could not run the worker:", result.error)
      return NextResponse.json({ error: result.error }, { status: result.status })
    }
    return NextResponse.json(result.payload)
  } catch (error) {
    console.error("Campaign delivery cron failed:", error)
    return NextResponse.json({ error: "Failed to run campaign deliveries" }, { status: 500 })
  }
}
