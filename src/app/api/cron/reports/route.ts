import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import {
  warmDefaultStudioReportSnapshots,
  warmStudioReportSnapshotSet,
} from "@/lib/reporting/studio-report-warmup"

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

  const rawLimit = request.nextUrl.searchParams.get("limit")
  const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined
  const rawMaxLocations = request.nextUrl.searchParams.get("maxLocations")
  const parsedMaxLocations = rawMaxLocations ? Number.parseInt(rawMaxLocations, 10) : undefined
  const periods = request.nextUrl.searchParams
    .get("periods")
    ?.split(",")
    .map((period) => period.trim())
    .filter(Boolean)
  const studioId = request.nextUrl.searchParams.get("studioId")?.trim()

  try {
    if (studioId) {
      const warmed = await warmStudioReportSnapshotSet({
        studioId,
        maxLocations: parsedMaxLocations,
        periods,
      })
      return NextResponse.json({
        ok: true,
        warmed: warmed.length,
        failed: 0,
        total: 1,
        results: [{ studioId, ok: true, snapshots: warmed.length, warmed }],
        ranAt: new Date().toISOString(),
      })
    }

    const result = await warmDefaultStudioReportSnapshots({
      limit: parsedLimit,
      maxLocations: parsedMaxLocations,
      periods,
    })
    return NextResponse.json({
      ok: true,
      ...result,
      ranAt: new Date().toISOString(),
    })
  } catch (error) {
    console.error("Report snapshot warmup failed:", error)
    return NextResponse.json({ error: "Failed to warm report snapshots" }, { status: 500 })
  }
}
