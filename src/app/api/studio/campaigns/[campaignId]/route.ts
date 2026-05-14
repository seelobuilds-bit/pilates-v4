import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { sendEmail, sendSMS } from "@/lib/communications"
import { evaluateStoredSegment } from "@/lib/segments"
import { canReachMarketingClient, marketingReachabilityWhere } from "@/lib/marketing/reachability"
import { appendMarketingOptOut, buildMarketingOptOutUrl } from "@/lib/marketing/opt-out"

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
        messages: {
          take: 100,
          orderBy: { createdAt: "desc" },
        },
      },
    })

    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    }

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
    const body = await request.json()
    const normalizedSegmentIds = Array.isArray(body.segmentIds)
      ? body.segmentIds.filter((value: unknown): value is string => typeof value === "string" && value.trim().length > 0)
      : typeof body.segmentId === "string" && body.segmentId.trim().length > 0
        ? [body.segmentId]
        : []
    const segments = await resolveSegmentsForStudio(studioId, normalizedSegmentIds)
    if (normalizedSegmentIds.length !== segments.length) {
      return NextResponse.json({ error: "One or more segments were not found" }, { status: 404 })
    }
    const location = await resolveLocationForStudio(studioId, body.locationId)
    if (body.locationId && !location) {
      return NextResponse.json({ error: "Location was not found" }, { status: 404 })
    }
    const hasTemplateField = Object.prototype.hasOwnProperty.call(body, "templateId")
    const template = hasTemplateField ? await resolveTemplateForStudio(studioId, body.templateId, body.channel) : null
    if (hasTemplateField && body.templateId && !template) {
      return NextResponse.json({ error: "Template was not found" }, { status: 404 })
    }

    const existingCampaign = await db.campaign.findFirst({
      where: { id: campaignId, studioId },
    })

    if (!existingCampaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    }

    // Don't allow editing sent campaigns
    if (existingCampaign.status === "SENT" || existingCampaign.status === "SENDING") {
      return NextResponse.json({ error: "Cannot edit a campaign that has been sent" }, { status: 400 })
    }

    await db.$transaction([
      db.campaign.update({
        where: { id: campaignId },
        data: {
          name: body.name,
          channel: body.channel,
          subject: body.subject,
          body: body.body,
          htmlBody: body.htmlBody,
          targetAll: body.targetAll,
          segmentId: segments[0]?.id || null,
          locationId: location?.id || null,
          ...(hasTemplateField ? { templateId: template?.id || null } : {}),
          scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : null,
          status: body.scheduledAt ? "SCHEDULED" : "DRAFT",
        },
      }),
      db.campaignSegmentTarget.deleteMany({
        where: { campaignId },
      }),
      db.campaignSegmentTarget.createMany({
        data: segments.map((segment) => ({
          campaignId,
          segmentId: segment.id,
        })),
      }),
    ])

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
      },
    })
  } catch (error) {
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

    await db.campaign.delete({
      where: { id: campaignId },
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting campaign:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// POST - Send/Launch the campaign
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
      },
    })

    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    }

    if (campaign.status === "SENT" || campaign.status === "SENDING") {
      return NextResponse.json({ error: "Campaign already sent" }, { status: 400 })
    }

    if (campaign.channel !== "EMAIL" && campaign.channel !== "SMS") {
      return NextResponse.json({ error: "Campaign channel must be email or SMS to send." }, { status: 400 })
    }

    const campaignChannel = campaign.channel

    // Update status to sending
    await db.campaign.update({
      where: { id: campaignId },
      data: { status: "SENDING" },
    })

    const targetedSegments =
      campaign.targetSegments.length > 0
        ? campaign.targetSegments.map((target) => target.segment)
        : campaign.segment
          ? [campaign.segment]
          : []

    if (!campaign.targetAll && targetedSegments.length === 0) {
      await db.campaign.update({
        where: { id: campaignId },
        data: { status: "DRAFT" },
      })
      return NextResponse.json({ error: "Select at least one segment or choose all clients before sending." }, { status: 400 })
    }

    let allowedClientIds: Set<string> | null = null
    if (!campaign.targetAll && targetedSegments.length > 0) {
      for (const segment of targetedSegments) {
        const evaluated = await evaluateStoredSegment(segment)
        const ids = new Set(evaluated.clients.map((client) => client.id))
        allowedClientIds =
          allowedClientIds == null ? ids : new Set([...allowedClientIds, ...ids])
      }
    }

    const clients = await db.client.findMany({
      where: {
        studioId,
        isActive: true,
        ...marketingReachabilityWhere(campaignChannel),
        ...(campaign.locationId
          ? {
              bookings: {
                some: {
                  classSession: {
                    locationId: campaign.locationId,
                  },
                },
              },
            }
          : {}),
        ...(allowedClientIds ? { id: { in: [...allowedClientIds] } } : {}),
      },
    })
    const reachableClients = clients.filter((client) => canReachMarketingClient(campaignChannel, client))

    if (reachableClients.length === 0) {
      await db.campaign.update({
        where: { id: campaignId },
        data: { status: campaign.scheduledAt ? "SCHEDULED" : "DRAFT" },
      })
      return NextResponse.json({ error: "No reachable recipients for this campaign channel." }, { status: 400 })
    }

    let sentCount = 0
    let failedCount = 0

    // Send to each client
    for (const client of reachableClients) {
      try {
        if (campaignChannel === "EMAIL") {
          if (!client.email) continue
          const optOutUrl = buildMarketingOptOutUrl({
            studioId,
            clientId: client.id,
            channel: "EMAIL",
            email: client.email,
          })
          const message = appendMarketingOptOut({
            body: campaign.body,
            htmlBody: campaign.htmlBody,
            channel: "EMAIL",
            optOutUrl,
          })
          
          const result = await sendEmail(studioId, {
            to: client.email,
            toName: `${client.firstName} ${client.lastName}`.trim(),
            subject: campaign.subject || "Message from your studio",
            body: message.body,
            htmlBody: message.htmlBody || undefined,
            clientId: client.id,
          })
          
          if (result.success) sentCount++
          else failedCount++
        } else if (campaignChannel === "SMS") {
          if (!client.phone) continue
          const optOutUrl = buildMarketingOptOutUrl({
            studioId,
            clientId: client.id,
            channel: "SMS",
            email: client.email,
          })
          const message = appendMarketingOptOut({
            body: campaign.body,
            channel: "SMS",
            optOutUrl,
          })
          
          const result = await sendSMS(studioId, {
            to: client.phone,
            toName: `${client.firstName} ${client.lastName}`,
            body: message.body,
            clientId: client.id,
          })
          
          if (result.success) sentCount++
          else failedCount++
        }
      } catch (error) {
        console.error(`Error sending to client ${client.id}:`, error)
        failedCount++
      }
    }

    // Update campaign stats
    await db.campaign.update({
      where: { id: campaignId },
      data: {
        status: "SENT",
        sentAt: new Date(),
        totalRecipients: reachableClients.length,
        sentCount,
        failedCount,
      },
    })

    return NextResponse.json({ 
      success: true,
      totalRecipients: reachableClients.length,
      sentCount,
      failedCount,
    })
  } catch (error) {
    console.error("Error sending campaign:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
