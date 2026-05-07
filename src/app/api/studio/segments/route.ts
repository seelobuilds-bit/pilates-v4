import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { evaluateSegmentRulesForStudio, getSegmentSummaries, serializeSegmentRules } from "@/lib/segments"

export async function GET() {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const segments = await getSegmentSummaries(session.user.studioId)
    return NextResponse.json({ segments })
  } catch (error) {
    console.error("Error fetching segments:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const body = await request.json()
    const name = String(body?.name || "").trim()
    const description = typeof body?.description === "string" ? body.description.trim() : null
    const serializedRules = serializeSegmentRules(body?.rules)

    if (!name) {
      return NextResponse.json({ error: "Segment name is required" }, { status: 400 })
    }

    const preview = await evaluateSegmentRulesForStudio(session.user.studioId, serializedRules)

    const segment = await db.segment.create({
      data: {
        studioId: session.user.studioId,
        name,
        description,
        rules: serializedRules,
        clientCount: preview.clients.length,
        lastCalculated: new Date(),
      },
    })

    return NextResponse.json({
      segment: {
        id: segment.id,
        name: segment.name,
        description: segment.description,
        type: "dynamic",
        clientCount: preview.clients.length,
        lastCalculated: segment.lastCalculated?.toISOString() || null,
        conditions: preview.rules.conditions,
      },
    })
  } catch (error) {
    console.error("Error creating segment:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
