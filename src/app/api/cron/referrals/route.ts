import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { isCronSecretAuthorization } from "@/lib/cron-auth"
import { isMissingReferralTable, processReferrals } from "@/lib/referrals"

// Every 10 minutes: friends who have now booked or bought count, members owed a reward get their
// code, and reward emails are sent. Studios without Refer a friend switched on are never looked at.

export const maxDuration = 60

export async function GET(request: NextRequest) {
  if (!isCronSecretAuthorization(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  try {
    return NextResponse.json(await processReferrals())
  } catch (error) {
    if (isMissingReferralTable(error)) return NextResponse.json({ skipped: "Refer a friend tables are not there yet" })
    console.error("Referral run failed:", error)
    return NextResponse.json({ error: "Referral run failed" }, { status: 500 })
  }
}
