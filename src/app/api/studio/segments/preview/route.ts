import { NextRequest, NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { describeSegmentCondition, evaluateSegmentRulesForStudio } from "@/lib/segments"

export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const body = await request.json()
    const evaluated = await evaluateSegmentRulesForStudio(session.user.studioId, body?.rules)

    return NextResponse.json({
      count: evaluated.clients.length,
      conditions: evaluated.rules.conditions.map(describeSegmentCondition),
      clients: evaluated.clients.slice(0, 25),
    })
  } catch (error) {
    console.error("Error previewing segment:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
