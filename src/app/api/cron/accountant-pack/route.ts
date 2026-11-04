import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { isCronSecretAuthorization } from "@/lib/cron-auth"
import { runAccountantPackSchedule } from "@/lib/accountancy/accountant-pack-send"

// Every morning at 07:00 UTC: studios with the monthly accountant email on (and the Accountancy
// switch on) send last month's pack once their chosen day has come. Each month goes once.

export const maxDuration = 300

export async function GET(request: NextRequest) {
  if (!isCronSecretAuthorization(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  try {
    return NextResponse.json({ ...(await runAccountantPackSchedule()), ranAt: new Date().toISOString() })
  } catch (error) {
    console.error("Accountant pack run failed:", error)
    return NextResponse.json({ error: "Accountant pack run failed" }, { status: 500 })
  }
}
