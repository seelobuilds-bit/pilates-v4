import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { runTextSweeps } from "@/lib/texts/automatic"

// Every minute: booking confirmation and class reminder texts for studios with texts on.
// Studios with "Text messages" off are never looked at beyond one settings query.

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

  try {
    return NextResponse.json(await runTextSweeps())
  } catch (error) {
    console.error("Text sweep failed:", error)
    return NextResponse.json({ error: "Text sweep failed" }, { status: 500 })
  }
}
