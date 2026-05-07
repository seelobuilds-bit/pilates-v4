import { NextRequest, NextResponse } from "next/server"
import {
  resolveMobileReportRangeInputFromBody,
  resolveMobileReportRangeInputFromSearchParams,
} from "@/lib/reporting/mobile-report-request"
import { resolveMobileReportRouteError } from "@/lib/reporting/mobile-report-route-errors"
import { getMobileReports } from "@/lib/reporting/mobile-reports"
import type { ReportRangeInput } from "@/lib/reporting/date-range"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

export const dynamic = "force-dynamic"
export const revalidate = 0

async function handleReportRequest(request: NextRequest, input: ReportRangeInput) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    if (auth.decoded.role === "OWNER" || auth.decoded.role === "TEACHER") {
      const moduleAccess = await getStudioModuleAccess(auth.studio.id)
      if (auth.decoded.role === "OWNER" && !moduleAccess.reportsEnabled) {
        return NextResponse.json({ error: "Access denied" }, { status: 403 })
      }
      if (auth.decoded.role === "TEACHER" && !moduleAccess.teacherReportsEnabled) {
        return NextResponse.json({ error: "Access denied" }, { status: 403 })
      }
    }

    const data = await getMobileReports(request.headers.get("authorization"), input)
    return NextResponse.json(data)
  } catch (error) {
    const routeError = resolveMobileReportRouteError(error)
    if (routeError.log) {
      console.error("Mobile reports error:", error)
    }
    return NextResponse.json({ error: routeError.message }, { status: routeError.status })
  }
}

export async function GET(request: NextRequest) {
  return handleReportRequest(request, resolveMobileReportRangeInputFromSearchParams(request.nextUrl.searchParams))
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null)
  return handleReportRequest(request, resolveMobileReportRangeInputFromBody(body))
}
