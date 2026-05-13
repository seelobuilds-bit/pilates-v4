import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"

async function resolveSegmentsForStudio(studioId: string, segmentIds: string[] = []) {
  if (segmentIds.length === 0) return []

  return db.segment.findMany({
    where: {
      studioId,
      id: { in: segmentIds },
    },
    select: {
      id: true,
      name: true,
    },
  })
}

async function resolveLocationForStudio(studioId: string, locationId: unknown) {
  if (typeof locationId !== "string" || locationId.trim().length === 0) return null

  return db.location.findFirst({
    where: {
      studioId,
      id: locationId,
    },
    select: {
      id: true,
    },
  })
}

async function resolveTemplateForStudio(studioId: string, templateId: unknown, channel: unknown) {
  if (typeof templateId !== "string" || templateId.trim().length === 0) return null

  return db.messageTemplate.findFirst({
    where: {
      studioId,
      id: templateId,
      type: channel === "SMS" ? "SMS" : "EMAIL",
    },
    select: {
      id: true,
    },
  })
}

// GET - Fetch all campaigns for the studio
export async function GET() {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const campaigns = await db.campaign.findMany({
      where: { studioId },
      orderBy: { createdAt: "desc" },
      include: {
        targetSegments: {
          include: {
            segment: {
              select: { id: true, name: true },
            },
          },
        },
        segment: {
          select: { id: true, name: true },
        },
        location: {
          select: { id: true, name: true },
        },
        template: {
          select: { id: true, name: true },
        },
        _count: {
          select: { messages: true },
        },
      },
    })

    return NextResponse.json({
      campaigns: campaigns.map((campaign) => ({
        ...campaign,
        segments:
          campaign.targetSegments.length > 0
            ? campaign.targetSegments.map((target) => target.segment)
            : campaign.segment
              ? [campaign.segment]
              : [],
      })),
    })
  } catch (error) {
    console.error("Error fetching campaigns:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// POST - Create a new campaign
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse
    const body = await request.json()
    const { 
      name, 
      channel, 
      subject, 
      body: messageBody, 
      htmlBody,
      targetAll,
      segmentId,
      segmentIds,
      locationId,
      templateId,
      scheduledAt,
    } = body

    if (!name || !channel || !messageBody) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }

    const normalizedSegmentIds = Array.isArray(segmentIds)
      ? segmentIds.filter((value: unknown): value is string => typeof value === "string" && value.trim().length > 0)
      : typeof segmentId === "string" && segmentId.trim().length > 0
        ? [segmentId]
        : []
    const segments = await resolveSegmentsForStudio(studioId, normalizedSegmentIds)
    if (normalizedSegmentIds.length !== segments.length) {
      return NextResponse.json({ error: "One or more segments were not found" }, { status: 404 })
    }
    const location = await resolveLocationForStudio(studioId, locationId)
    if (locationId && !location) {
      return NextResponse.json({ error: "Location was not found" }, { status: 404 })
    }
    const template = await resolveTemplateForStudio(studioId, templateId, channel)
    if (templateId && !template) {
      return NextResponse.json({ error: "Template was not found" }, { status: 404 })
    }

    const campaign = await db.campaign.create({
      data: {
        studioId,
        name,
        channel,
        subject,
        body: messageBody,
        htmlBody,
        targetAll: targetAll || false,
        segmentId: segments[0]?.id || null,
        locationId: location?.id || null,
        templateId: template?.id || null,
        scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
        status: scheduledAt ? "SCHEDULED" : "DRAFT",
        targetSegments: {
          create: segments.map((segment) => ({
            segmentId: segment.id,
          })),
        },
      },
      include: {
        targetSegments: {
          include: {
            segment: {
              select: { id: true, name: true },
            },
          },
        },
        segment: true,
        location: true,
        template: true,
      },
    })

    return NextResponse.json({
      campaign: {
        ...campaign,
        segments:
          campaign.targetSegments.length > 0
            ? campaign.targetSegments.map((target) => target.segment)
            : campaign.segment
              ? [campaign.segment]
              : [],
      },
    })
  } catch (error) {
    console.error("Error creating campaign:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
