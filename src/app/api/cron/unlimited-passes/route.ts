import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { isCronSecretAuthorization } from "@/lib/cron-auth"
import { expireFinishedUnlimitedPasses } from "@/lib/unlimited-pass-expiry"

// Every night: unlimited passes ("unlimited classes for 14 days") whose days are over, counted from
// the member's first booked class, lose the credits they have left. Passes not started are left alone.

export const maxDuration = 60

export async function GET(request: NextRequest) {
  if (!isCronSecretAuthorization(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  try {
    return NextResponse.json(await expireFinishedUnlimitedPasses())
  } catch (error) {
    console.error("Unlimited pass expiry failed:", error)
    return NextResponse.json({ error: "Unlimited pass expiry failed" }, { status: 500 })
  }
}
