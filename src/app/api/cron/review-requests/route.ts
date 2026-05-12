import { NextRequest, NextResponse } from "next/server"
import { resyncReviewRequestAutomationJobs } from "@/lib/automation-jobs"
import { getSession } from "@/lib/session"

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return false
  return request.headers.get("authorization") === `Bearer ${cronSecret}`
}

function parseLimit(value: string | null) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 50
  return Math.min(Math.max(Math.round(parsed), 1), 200)
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  try {
    const studioId = request.nextUrl.searchParams.get("studioId")
    const result = await resyncReviewRequestAutomationJobs({
      studioId: studioId?.trim() || null,
      limit: parseLimit(request.nextUrl.searchParams.get("limit")),
    })

    return NextResponse.json({
      ok: true,
      ...result,
      ranAt: new Date().toISOString(),
    })
  } catch (error) {
    console.error("Review request automation cron failed:", error)
    return NextResponse.json({ error: "Failed to resync review request automations" }, { status: 500 })
  }
}
