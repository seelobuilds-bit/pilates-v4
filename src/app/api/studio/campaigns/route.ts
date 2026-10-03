import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import {
  normalizeCampaignExclusionIds,
  resolveCampaignExclusionsForStudio,
} from "@/lib/marketing/campaign-exclusion-targets"
import {
  loadCampaignConversions,
  shouldListCampaignConversion,
  type CampaignConversionSummary,
} from "@/lib/marketing/campaign-conversions"
import { getSession } from "@/lib/session"
import { parseCampaignAbFields } from "@/lib/marketing/campaign-ab-test"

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
      id: locationId.trim(),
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
      id: templateId.trim(),
      type: channel === "SMS" ? "SMS" : "EMAIL",
    },
    select: {
      id: true,
    },
  })
}

async function resolvePromotionForStudio(studioId: string, promotionId: unknown) {
  if (typeof promotionId !== "string" || !promotionId.trim()) return null
  return db.promotion.findFirst({
    where: { id: promotionId.trim(), studioId, active: true },
    select: { id: true, code: true, name: true, startsAt: true, endsAt: true },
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
        promotion: { select: { id: true, name: true, code: true, active: true } },
        exclusionTargets: {
          include: {
            excludedCampaign: {
              select: {
                id: true,
                name: true,
                channel: true,
                status: true,
                totalRecipients: true,
                sentAt: true,
                createdAt: true,
              },
            },
          },
        },
        _count: {
          select: { messages: true },
        },
      },
    })

    // "X of Y booked from this email": one deliveries query plus one bookings query for the
    // whole list. A failure here must not take the campaign list down with it.
    const conversions = await loadCampaignConversions(
      studioId,
      campaigns.filter(shouldListCampaignConversion).map((campaign) => campaign.id)
    ).catch((error) => {
      console.error("Error loading campaign conversions:", error)
      return new Map<string, CampaignConversionSummary>()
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
        excludedCampaigns: campaign.exclusionTargets.map((target) => target.excludedCampaign),
        conversion: conversions.get(campaign.id) ?? null,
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
    const requestBody = await request.json().catch(() => null)
    if (!requestBody || typeof requestBody !== "object" || Array.isArray(requestBody)) {
      return NextResponse.json({ error: "Invalid campaign payload" }, { status: 400 })
    }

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
      promotionId,
      excludedCampaignIds,
      scheduledAt,
    } = requestBody as Record<string, unknown>

    if (channel !== "EMAIL" && channel !== "SMS") {
      return NextResponse.json({ error: "Campaign channel must be EMAIL or SMS" }, { status: 400 })
    }
    if (typeof name !== "string" || !name.trim()) {
      return NextResponse.json({ error: "Campaign name is required" }, { status: 400 })
    }
    if (typeof messageBody !== "string" || !messageBody.trim()) {
      return NextResponse.json({ error: "Campaign body is required" }, { status: 400 })
    }
    if (channel === "EMAIL" && (typeof subject !== "string" || !subject.trim())) {
      return NextResponse.json({ error: "Email campaigns require a subject" }, { status: 400 })
    }
    const abTest = parseCampaignAbFields(requestBody as Record<string, unknown>, channel)
    if (!abTest.ok) {
      return NextResponse.json({ error: abTest.error }, { status: 400 })
    }

    let parsedScheduledAt: Date | null = null
    if (scheduledAt !== null && scheduledAt !== undefined && scheduledAt !== "") {
      if (typeof scheduledAt !== "string") {
        return NextResponse.json({ error: "Invalid scheduled date" }, { status: 400 })
      }
      parsedScheduledAt = new Date(scheduledAt)
    }
    if (parsedScheduledAt && Number.isNaN(parsedScheduledAt.getTime())) {
      return NextResponse.json({ error: "Invalid scheduled date" }, { status: 400 })
    }

    const rawSegmentIds = Array.isArray(segmentIds) ? segmentIds : [segmentId]
    const normalizedSegmentIds = [...new Set(
      rawSegmentIds
        .filter((value: unknown): value is string => typeof value === "string")
        .map((value) => value.trim())
        .filter(Boolean)
    )]
    const segments = await resolveSegmentsForStudio(studioId, normalizedSegmentIds)
    if (normalizedSegmentIds.length !== segments.length) {
      return NextResponse.json({ error: "One or more segments were not found" }, { status: 404 })
    }
    const normalizedExcludedCampaignIds = normalizeCampaignExclusionIds(excludedCampaignIds)
    const excludedCampaigns = await resolveCampaignExclusionsForStudio({
      studioId,
      channel,
      excludedCampaignIds: normalizedExcludedCampaignIds,
    })
    if (normalizedExcludedCampaignIds.length !== excludedCampaigns.length) {
      return NextResponse.json(
        { error: "One or more excluded campaigns were not found for this channel" },
        { status: 404 }
      )
    }
    const location = await resolveLocationForStudio(studioId, locationId)
    if (locationId && !location) {
      return NextResponse.json({ error: "Location was not found" }, { status: 404 })
    }
    const template = await resolveTemplateForStudio(studioId, templateId, channel)
    if (templateId && !template) {
      return NextResponse.json({ error: "Template was not found" }, { status: 404 })
    }
    const promotion = await resolvePromotionForStudio(studioId, promotionId)
    if (promotionId && !promotion) {
      return NextResponse.json({ error: "Active discount code was not found" }, { status: 404 })
    }
    const campaignRunAt = parsedScheduledAt || new Date()
    if (promotion?.startsAt && promotion.startsAt > campaignRunAt) {
      return NextResponse.json({ error: "The discount code is not active by the campaign send time" }, { status: 400 })
    }
    if (promotion?.endsAt && promotion.endsAt <= campaignRunAt) {
      return NextResponse.json({ error: "The discount code expires before the campaign send time" }, { status: 400 })
    }

    const campaign = await db.campaign.create({
      data: {
        studioId,
        name: name.trim(),
        channel,
        subject: channel === "EMAIL" ? (subject as string).trim() : null,
        body: messageBody.trim(),
        htmlBody: channel === "EMAIL" && typeof htmlBody === "string"
          ? htmlBody.trim() || null
          : null,
        ...abTest.fields,
        targetAll: targetAll === true,
        segmentId: segments[0]?.id || null,
        locationId: location?.id || null,
        templateId: template?.id || null,
        promotionId: promotion?.id || null,
        scheduledAt: parsedScheduledAt,
        // Delivery is only armed by the explicit, idempotent launch endpoint.
        // Keeping creation as DRAFT prevents old or partially-created campaigns
        // from being picked up by a background worker unexpectedly.
        status: "DRAFT",
        targetSegments: {
          create: segments.map((segment) => ({
            segmentId: segment.id,
          })),
        },
        exclusionTargets: {
          create: excludedCampaigns.map((excludedCampaign) => ({
            excludedCampaignId: excludedCampaign.id,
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
        promotion: true,
        exclusionTargets: {
          include: {
            excludedCampaign: {
              select: {
                id: true,
                name: true,
                channel: true,
                status: true,
                totalRecipients: true,
                sentAt: true,
                createdAt: true,
              },
            },
          },
        },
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
        excludedCampaigns: campaign.exclusionTargets.map((target) => target.excludedCampaign),
      },
    })
  } catch (error) {
    console.error("Error creating campaign:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
