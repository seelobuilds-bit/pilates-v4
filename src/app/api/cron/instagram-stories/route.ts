import { NextRequest, NextResponse } from "next/server"
import { isCronSecretAuthorization } from "@/lib/cron-auth"
import { runInstagramStorySweep } from "@/lib/instagram-stories/runner"
import { getSession } from "@/lib/session"

// Every ten minutes: auto stories for studios with CURRENT's "Auto stories" switch on and the
// owner's own switch on. Studios with it off cost one settings query. Also renews Instagram logins.

export const maxDuration = 60

export async function GET(request: NextRequest) {
  if (!isCronSecretAuthorization(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  try {
    return NextResponse.json(await runInstagramStorySweep())
  } catch (error) {
    console.error("Instagram story sweep failed:", error)
    return NextResponse.json({ error: "Instagram story sweep failed" }, { status: 500 })
  }
}
