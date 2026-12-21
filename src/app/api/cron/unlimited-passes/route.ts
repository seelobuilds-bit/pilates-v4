import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { isCronSecretAuthorization } from "@/lib/cron-auth"
import { expireEndedPasses, expireFinishedUnlimitedPasses } from "@/lib/unlimited-pass-expiry"

// Every night: first, every pass past its own end date loses the credits it has left (so the
// studio's screens match what members can book). Then unlimited passes ("unlimited classes for 14 days") whose days are over, counted from
// the member's first booked class, lose the credits they have left. Passes not started are left alone.

export const maxDuration = 300

export async function GET(request: NextRequest) {
  if (!isCronSecretAuthorization(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  try {
    const ended = await expireEndedPasses()
    const unlimited = await expireFinishedUnlimitedPasses()
    return NextResponse.json({ ended, unlimited })
  } catch (error) {
    console.error("Unlimited pass expiry failed:", error)
    return NextResponse.json({ error: "Unlimited pass expiry failed" }, { status: 500 })
  }
}
