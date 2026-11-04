import { NextResponse } from "next/server"
import { db } from "./db"
import { resolveOwnerReportRange, type OwnerReportRange } from "./owner-report-helpers"
import { resolveStudioTimeZone } from "./timezone"

// The studio's currency and time zone plus the period asked for, for the owner reports
// (Refer a friend report, Affiliate report). The studio always comes from the owner's session.

export async function loadOwnerReportContext(
  studioId: string,
  searchParams: URLSearchParams
): Promise<{ response: NextResponse } | { range: OwnerReportRange; currency: string; timeZone: string }> {
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { timezone: true, country: true, stripeCurrency: true } })
  if (!studio) return { response: NextResponse.json({ error: "Studio not found" }, { status: 404 }) }
  const timeZone = resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country }) || "UTC"
  const resolved = resolveOwnerReportRange(searchParams, { timeZone })
  if (!resolved.ok) return { response: NextResponse.json({ error: resolved.error }, { status: 400 }) }
  return { range: resolved.range, currency: (studio.stripeCurrency || "usd").toLowerCase(), timeZone }
}

export function csvDownload(csv: string, fileName: string) {
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName.replace(/[^a-zA-Z0-9._-]+/g, "-")}"`,
      "Cache-Control": "private, no-store",
    },
  })
}
