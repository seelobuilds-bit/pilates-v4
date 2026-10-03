import { NextRequest, NextResponse } from "next/server"
import { loadEmailLinkClickSummary } from "@/lib/marketing/email-link-clicks"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import {
  normalizeCampaignExclusionIds,
  resolveCampaignExclusionsForStudio,
} from "@/lib/marketing/campaign-exclusion-targets"
import {
  loadCampaignConversions,
  type CampaignConversionSummary,
} from "@/lib/marketing/campaign-conversions"
import { getSession } from "@/lib/session"
import { parseCampaignAbFields } from "@/lib/marketing/campaign-ab-test"
import {
  CampaignDeliveryError,
  cancelCampaignDeliveries,
  queueCampaignDeliveries,
} from "@/lib/campaign-deliveries"

export const maxDuration = 60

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
      studioId: true,
      rules: true,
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
    select: { id: true },
  })
}

// GET - Fetch a specific campaign
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse
    const { campaignId } = await params

    const campaign = await db.campaign.findFirst({
      where: { id: campaignId, studioId },
      include: {
        targetSegments: {
          include: {
            segment: true,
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
        // The last 100 sent emails used to ride along here (about 250 KB) though the page never
        // shows them; who got the email is on the People list, loaded a page at a time.
      },
    })

    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    }

    // "X of Y booked from this email". Anything actually sent qualifies (including a campaign
    // stopped part-way); a failure here must not take the campaign page down with it.
    const conversions =
      campaign.sentCount > 0
        ? await loadCampaignConversions(studioId, [campaign.id]).catch((error) => {
            console.error("Error loading campaign conversions:", error)
            return new Map<string, CampaignConversionSummary>()
          })
        : new Map<string, CampaignConversionSummary>()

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
        conversion: conversions.get(campaign.id) ?? null,
        linkClicks: campaign.clickedCount > 0 ? await loadEmailLinkClickSummary({ campaignId: campaign.id }) : [],
      },
    })
  } catch (error) {
    console.error("Error fetching campaign:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// PATCH - Update a campaign
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse
    const { campaignId } = await params
    const requestBody = await request.json().catch(() => null)
    if (!requestBody || typeof requestBody !== "object" || Array.isArray(requestBody)) {
      return NextResponse.json({ error: "Invalid campaign payload" }, { status: 400 })
    }
    const body = requestBody as Record<string, unknown>
    if (body.channel !== "EMAIL" && body.channel !== "SMS") {
      return NextResponse.json({ error: "Campaign channel must be EMAIL or SMS" }, { status: 400 })
    }
    if (typeof body.name !== "string" || !body.name.trim()) {
      return NextResponse.json({ error: "Campaign name is required" }, { status: 400 })
    }
    if (typeof body.body !== "string" || !body.body.trim()) {
      return NextResponse.json({ error: "Campaign body is required" }, { status: 400 })
    }
    if (body.channel === "EMAIL" && (typeof body.subject !== "string" || !body.subject.trim())) {
      return NextResponse.json({ error: "Email campaigns require a subject" }, { status: 400 })
    }
    const channel = body.channel
    const normalizedName = body.name.trim()
    const normalizedBody = body.body.trim()
    const normalizedSubject = channel === "EMAIL" ? (body.subject as string).trim() : null
    const normalizedHtmlBody = channel === "EMAIL" && typeof body.htmlBody === "string"
      ? body.htmlBody.trim() || null
      : null
    // Older screens don't send the A/B fields: a save from them leaves the A/B test as it was.
    const hasAbTestField = Object.prototype.hasOwnProperty.call(body, "abTestEnabled")
    const abTest = hasAbTestField ? parseCampaignAbFields(body, channel) : null
    if (abTest && !abTest.ok) {
      return NextResponse.json({ error: abTest.error }, { status: 400 })
    }

    const rawSegmentIds = Array.isArray(body.segmentIds) ? body.segmentIds : [body.segmentId]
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
    const location = await resolveLocationForStudio(studioId, body.locationId)
    if (body.locationId && !location) {
      return NextResponse.json({ error: "Location was not found" }, { status: 404 })
    }
    const hasTemplateField = Object.prototype.hasOwnProperty.call(body, "templateId")
    const template = hasTemplateField ? await resolveTemplateForStudio(studioId, body.templateId, channel) : null
    if (hasTemplateField && body.templateId && !template) {
      return NextResponse.json({ error: "Template was not found" }, { status: 404 })
    }
    const hasPromotionField = Object.prototype.hasOwnProperty.call(body, "promotionId")
    const promotion = hasPromotionField ? await resolvePromotionForStudio(studioId, body.promotionId) : null
    if (hasPromotionField && body.promotionId && !promotion) {
      return NextResponse.json({ error: "Active discount code was not found" }, { status: 404 })
    }
    const hasExclusionField = Object.prototype.hasOwnProperty.call(body, "excludedCampaignIds")
    const normalizedExcludedCampaignIds = hasExclusionField
      ? normalizeCampaignExclusionIds(body.excludedCampaignIds)
      : []

    const existingCampaign = await db.campaign.findFirst({
      where: { id: campaignId, studioId },
    })

    if (!existingCampaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    }

    // Once delivery is queued, content and audience are immutable so retries
    // always use the same provider payload and cannot duplicate changed mail.
    if (existingCampaign.status !== "DRAFT") {
      return NextResponse.json({ error: "Only draft campaigns can be edited" }, { status: 400 })
    }

    const excludedCampaigns = hasExclusionField
      ? await resolveCampaignExclusionsForStudio({
          studioId,
          channel,
          excludedCampaignIds: normalizedExcludedCampaignIds,
          campaignId,
        })
      : []
    if (hasExclusionField && normalizedExcludedCampaignIds.length !== excludedCampaigns.length) {
      return NextResponse.json(
        { error: "One or more excluded campaigns were not found for this channel" },
        { status: 404 }
      )
    }

    let parsedScheduledAt: Date | null = null
    if (body.scheduledAt !== null && body.scheduledAt !== undefined && body.scheduledAt !== "") {
      if (typeof body.scheduledAt !== "string") {
        return NextResponse.json({ error: "Invalid scheduled date" }, { status: 400 })
      }
      parsedScheduledAt = new Date(body.scheduledAt)
    }
    if (parsedScheduledAt && Number.isNaN(parsedScheduledAt.getTime())) {
      return NextResponse.json({ error: "Invalid scheduled date" }, { status: 400 })
    }

    await db.$transaction(async (tx) => {
      const claim = await tx.campaign.updateMany({
        where: { id: campaignId, studioId, status: "DRAFT" },
        data: {
          name: normalizedName,
          channel,
          subject: normalizedSubject,
          body: normalizedBody,
          htmlBody: normalizedHtmlBody,
          ...(abTest?.ok ? abTest.fields : {}),
          // A text campaign never keeps an A/B test.
          ...(channel !== "EMAIL" ? { abTestEnabled: false } : {}),
          targetAll: body.targetAll === true,
          segmentId: segments[0]?.id || null,
          locationId: location?.id || null,
          ...(hasTemplateField ? { templateId: template?.id || null } : {}),
          ...(hasPromotionField ? { promotionId: promotion?.id || null } : {}),
          scheduledAt: parsedScheduledAt,
          status: "DRAFT",
        },
      })
      if (claim.count === 0) {
        throw new CampaignDeliveryError("Campaign was queued while changes were being saved", 409)
      }

      await tx.campaignSegmentTarget.deleteMany({
        where: { campaignId },
      })
      await tx.campaignSegmentTarget.createMany({
        data: segments.map((segment) => ({
          campaignId,
          segmentId: segment.id,
        })),
      })

      if (hasExclusionField) {
        await tx.campaignExclusionTarget.deleteMany({
          where: { campaignId },
        })
        await tx.campaignExclusionTarget.createMany({
          data: excludedCampaigns.map((excludedCampaign) => ({
            campaignId,
            excludedCampaignId: excludedCampaign.id,
          })),
        })
      }
    })

    const campaign = await db.campaign.findUnique({
      where: { id: campaignId },
      include: {
        targetSegments: {
          include: {
            segment: true,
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
          campaign?.targetSegments.length
            ? campaign.targetSegments.map((target) => target.segment)
            : campaign?.segment
              ? [campaign.segment]
              : [],
        excludedCampaigns: campaign?.exclusionTargets.map((target) => target.excludedCampaign) ?? [],
      },
    })
  } catch (error) {
    if (error instanceof CampaignDeliveryError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error("Error updating campaign:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// DELETE - Delete a campaign
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse
    const { campaignId } = await params

    const campaign = await db.campaign.findFirst({
      where: { id: campaignId, studioId },
    })

    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    }

    if (campaign.status !== "DRAFT") {
      return NextResponse.json(
        { error: "Only draft campaigns can be deleted. Cancel a queued campaign instead." },
        { status: 409 }
      )
    }

    const deleted = await db.campaign.deleteMany({
      where: { id: campaignId, studioId, status: "DRAFT" },
    })
    if (deleted.count === 0) {
      return NextResponse.json(
        { error: "Campaign was queued before it could be deleted" },
        { status: 409 }
      )
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting campaign:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// POST - Materialize and dispatch the campaign's durable delivery queue.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse
    const { campaignId } = await params
    const body = await request.json().catch(() => null)

    if (body?.action === "cancel") {
      const result = await cancelCampaignDeliveries(campaignId, studioId)
      if (!result.cancelled) {
        return NextResponse.json(
          { error: "Campaign is not in a cancellable state" },
          { status: 409 }
        )
      }
      return NextResponse.json({ success: true, ...result })
    }
    if (body?.action && body.action !== "launch") {
      return NextResponse.json({ error: "Unsupported campaign action" }, { status: 400 })
    }

    const result = await queueCampaignDeliveries({ campaignId, studioId })
    return NextResponse.json({
      success: true,
      ...result,
    }, { status: result.alreadyQueued ? 200 : 202 })
  } catch (error) {
    if (error instanceof CampaignDeliveryError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error("Error queueing campaign:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
