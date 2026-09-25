import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { describeSegmentCondition, evaluateStoredSegment, serializeSegmentRules } from "@/lib/segments"
import { canReachMarketingClient } from "@/lib/marketing/reachability"
import {
  listSegmentJoinedAutomationsForSegment,
  rebaselineSegmentJoinedAutomationsForSegment,
} from "@/lib/automation-jobs"

async function resolveSegment(studioId: string, segmentId: string) {
  return db.segment.findFirst({
    where: { id: segmentId, studioId },
  })
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ segmentId: string }> }
) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const { segmentId } = await params
    const segment = await resolveSegment(session.user.studioId, segmentId)
    if (!segment) {
      return NextResponse.json({ error: "Segment not found" }, { status: 404 })
    }

    const [evaluated, watchingAutomations] = await Promise.all([
      evaluateStoredSegment(segment),
      listSegmentJoinedAutomationsForSegment(session.user.studioId, segment.id),
    ])
    // Who a campaign would actually reach: said yes to marketing, active, with an address.
    const emailReachable = evaluated.clients.filter((client) => canReachMarketingClient("EMAIL", client)).length
    const smsReachable = evaluated.clients.filter((client) => canReachMarketingClient("SMS", client)).length
    const totalBookings = evaluated.clients.reduce((sum, client) => sum + client.totalBookings, 0)

    return NextResponse.json({
      segment: {
        id: segment.id,
        name: segment.name,
        description: segment.description,
        type: "dynamic",
        clientCount: evaluated.clients.length,
        lastCalculated: new Date().toISOString(),
        conditions: evaluated.rules.conditions.map(describeSegmentCondition),
        rawRules: evaluated.rules,
        watchingAutomations,
      },
      stats: {
        totalClients: evaluated.clients.length,
        emailReachable,
        smsReachable,
        averageBookings: evaluated.clients.length > 0 ? Math.round(totalBookings / evaluated.clients.length) : 0,
      },
      clients: evaluated.clients,
    })
  } catch (error) {
    console.error("Error fetching segment detail:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ segmentId: string }> }
) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const { segmentId } = await params
    const existing = await resolveSegment(session.user.studioId, segmentId)
    if (!existing) {
      return NextResponse.json({ error: "Segment not found" }, { status: 404 })
    }

    const body = await request.json()
    const name = String(body?.name || existing.name).trim()
    const description = typeof body?.description === "string" ? body.description.trim() : existing.description
    const serializedRules = serializeSegmentRules(body?.rules ?? existing.rules)
    const evaluated = await evaluateStoredSegment({ studioId: existing.studioId, rules: serializedRules })

    const updated = await db.segment.update({
      where: { id: segmentId },
      data: {
        name,
        description,
        rules: serializedRules,
        clientCount: evaluated.clients.length,
        lastCalculated: new Date(),
      },
    })

    // Editing a group never emails everyone who suddenly fits it: live "joins a
    // group" automations re-record who is in it now, and only later joiners get them.
    if (serializedRules !== existing.rules) {
      await rebaselineSegmentJoinedAutomationsForSegment(existing.studioId, segmentId)
    }

    return NextResponse.json({
      segment: {
        id: updated.id,
        name: updated.name,
        description: updated.description,
        type: "dynamic",
        clientCount: evaluated.clients.length,
        lastCalculated: updated.lastCalculated?.toISOString() || null,
        conditions: evaluated.rules.conditions.map(describeSegmentCondition),
        rawRules: evaluated.rules,
      },
    })
  } catch (error) {
    console.error("Error updating segment:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ segmentId: string }> }
) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const { segmentId } = await params
    const existing = await resolveSegment(session.user.studioId, segmentId)
    if (!existing) {
      return NextResponse.json({ error: "Segment not found" }, { status: 404 })
    }

    const [automationCount, campaignCount] = await Promise.all([
      db.automation.count({
        where: {
          studioId: session.user.studioId,
          OR: [
            { segmentId },
            { targetSegments: { some: { segmentId } } },
          ],
        },
      }),
      db.campaign.count({
        where: {
          studioId: session.user.studioId,
          OR: [
            { segmentId },
            { targetSegments: { some: { segmentId } } },
          ],
        },
      }),
    ])

    if (automationCount > 0 || campaignCount > 0) {
      return NextResponse.json(
        {
          error: "This segment is still linked to automations or campaigns. Remove those links before deleting it.",
        },
        { status: 400 }
      )
    }

    await db.segment.delete({ where: { id: segmentId } })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting segment:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
