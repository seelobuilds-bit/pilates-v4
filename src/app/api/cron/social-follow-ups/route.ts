import { NextRequest, NextResponse } from "next/server"
import { processInstagramFollowUps } from "@/lib/social/follow-ups"
import { getSession } from "@/lib/session"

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

  try {
    const result = await processInstagramFollowUps()
    return NextResponse.json(result)
  } catch (error) {
    console.error("Social follow-up cron failed:", error)
    return NextResponse.json({ error: "Failed to process social follow-ups" }, { status: 500 })
  }
}
