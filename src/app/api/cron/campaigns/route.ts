import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"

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
    const response = await fetch(`${request.nextUrl.origin}/api/internal/campaigns/run`, {
      method: "POST",
      headers: { "x-automation-secret": workerSecret },
      cache: "no-store",
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      return NextResponse.json(
        { error: payload?.error || "Failed to run campaign deliveries" },
        { status: response.status }
      )
    }
    return NextResponse.json(payload)
  } catch (error) {
    console.error("Campaign delivery cron failed:", error)
    return NextResponse.json({ error: "Failed to run campaign deliveries" }, { status: 500 })
  }
}
