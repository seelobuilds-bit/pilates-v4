import { NextRequest, NextResponse } from "next/server"
import { csvDownload, loadOwnerReportContext } from "@/lib/owner-report-studio"
import { requireReferralStudioAccess } from "@/lib/referral-studio"
import { loadReferralReport } from "@/lib/referral-reports"
import { referralFriendsCsv, referralReferrersCsv } from "@/lib/referral-reports-logic"
import { isMissingReferralTable, REFERRALS_SCHEMA_PENDING_MESSAGE } from "@/lib/referrals"

const NO_STORE = { "Cache-Control": "private, no-store" }

// Marketing > Offers > Refer a friend > Report. Owner only, this studio only, read-only.
// ?days=30|90|365 or ?startDate&endDate; ?download=members|friends returns a CSV file.
export async function GET(request: NextRequest) {
  try {
    const access = await requireReferralStudioAccess()
    if ("response" in access) return access.response
    const context = await loadOwnerReportContext(access.studioId, request.nextUrl.searchParams)
    if ("response" in context) return context.response

    const download = request.nextUrl.searchParams.get("download")
    if (download && download !== "members" && download !== "friends") {
      return NextResponse.json({ error: "Unknown download" }, { status: 400 })
    }
    const report = await loadReferralReport({
      studioId: access.studioId,
      range: context.range,
      studioCurrency: context.currency,
      timeZone: context.timeZone,
      friendLimit: download === "friends" ? Number.MAX_SAFE_INTEGER : undefined,
    })
    const period = `${context.range.firstDay}-to-${context.range.lastDay}`
    if (download === "members") return csvDownload(referralReferrersCsv(report), `refer-a-friend-members-${period}.csv`)
    if (download === "friends") {
      return csvDownload(referralFriendsCsv(report.friends, { currency: report.currency, timeZone: context.timeZone }), `refer-a-friend-friends-${period}.csv`)
    }
    return NextResponse.json(
      { ...report, period: { firstDay: context.range.firstDay, lastDay: context.range.lastDay, days: context.range.days }, timeZone: context.timeZone },
      { headers: NO_STORE }
    )
  } catch (error) {
    if (isMissingReferralTable(error)) {
      return NextResponse.json({ error: REFERRALS_SCHEMA_PENDING_MESSAGE, code: "SCHEMA_PENDING" }, { status: 409, headers: NO_STORE })
    }
    console.error("Failed to load the refer a friend report:", error)
    return NextResponse.json({ error: "The report could not be loaded. Please try again." }, { status: 500 })
  }
}
