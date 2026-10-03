import { NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { loadEmailSourceOptions } from "@/lib/marketing/email-recipients"

// GET - The studio's sent campaigns and its automations, for the "Email results" segment rule.
export async function GET() {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    return NextResponse.json(await loadEmailSourceOptions(session.user.studioId))
  } catch (error) {
    console.error("Error loading segment email options:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
