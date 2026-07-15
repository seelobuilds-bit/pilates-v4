import { NextRequest, NextResponse } from "next/server"
import { cancelCampaignDeliveries } from "@/lib/campaign-deliveries"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { summarizeDeliveryMetrics } from "@/lib/marketing/analytics"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"

type MobileCampaignStatusAction = "cancel"

async function resolveOwnerStudio(request: NextRequest) {
  const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
  if (!auth.ok) {
    if (auth.reason === "missing_token") {
      return { error: NextResponse.json({ error: "Missing bearer token" }, { status: 401 }) } as const
    }
    if (auth.reason === "invalid_token") {
      return { error: NextResponse.json({ error: "Invalid token" }, { status: 401 }) } as const
    }
    return { error: NextResponse.json({ error: "Studio not found" }, { status: 401 }) } as const
  }

  const decoded = auth.decoded

  if (decoded.role !== "OWNER") {
    return {
      error: NextResponse.json({ error: "Marketing is available for studio owner accounts only" }, { status: 403 }),
    } as const
  }

  const disabledResponse = await requireStudioFeatureGate(auth.studio.id, "marketingEnabled", "Marketing")
  if (disabledResponse) {
    return { error: disabledResponse } as const
  }

  return {
    studio: toMobileStudioSummary(auth.studio),
  } as const
}

function resolveCampaignStatusTransition(currentStatus: string, action: MobileCampaignStatusAction) {
  if (action !== "cancel") {
    return { error: "Invalid action." } as const
  }

  if (currentStatus === "SENDING" || currentStatus === "SENT") {
    return { error: "Sent campaigns cannot be cancelled." } as const
  }

  if (currentStatus === "CANCELLED") {
    return { status: "CANCELLED" as const }
  }

  return { status: "CANCELLED" as const }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const auth = await resolveOwnerStudio(request)
    if ("error" in auth) {
      return auth.error
    }

    const studio = auth.studio
    const { campaignId } = await params
    const campaign = await db.campaign.findFirst({
      where: {
        id: campaignId,
        studioId: studio.id,
      },
      select: {
        id: true,
        name: true,
        channel: true,
        status: true,
        subject: true,
        body: true,
        htmlBody: true,
        scheduledAt: true,
        sentAt: true,
        targetAll: true,
        totalRecipients: true,
        sentCount: true,
        deliveredCount: true,
        openedCount: true,
        clickedCount: true,
        failedCount: true,
        createdAt: true,
        updatedAt: true,
        segment: {
          select: {
            id: true,
            name: true,
          },
        },
        targetSegments: {
          include: {
            segment: {
              select: { id: true, name: true },
            },
          },
        },
        location: {
          select: {
            id: true,
            name: true,
          },
        },
        template: {
          select: {
            id: true,
            name: true,
            type: true,
          },
        },
        messages: {
          select: {
            id: true,
            channel: true,
            direction: true,
            status: true,
            toAddress: true,
            toName: true,
            sentAt: true,
            deliveredAt: true,
            openedAt: true,
            clickedAt: true,
            failedReason: true,
            createdAt: true,
          },
          orderBy: {
            createdAt: "desc",
          },
          take: 120,
        },
      },
    })

    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    }
    const stats = summarizeDeliveryMetrics(
      campaign.sentCount,
      campaign.deliveredCount,
      campaign.openedCount,
      campaign.clickedCount,
      campaign.failedCount
    )

    return NextResponse.json({
      role: "OWNER",
      studio: {
        id: studio.id,
        name: studio.name,
        subdomain: studio.subdomain,
        primaryColor: studio.primaryColor,
        currency: studio.currency,
      },
      campaign: {
        id: campaign.id,
        name: campaign.name,
        channel: campaign.channel,
        status: campaign.status,
        subject: campaign.subject,
        body: campaign.body,
        htmlBody: campaign.htmlBody,
        scheduledAt: campaign.scheduledAt?.toISOString() || null,
        sentAt: campaign.sentAt?.toISOString() || null,
        targetAll: campaign.targetAll,
        totalRecipients: campaign.totalRecipients,
        sentCount: campaign.sentCount,
        deliveredCount: campaign.deliveredCount,
        openedCount: campaign.openedCount,
        clickedCount: campaign.clickedCount,
        failedCount: campaign.failedCount,
        createdAt: campaign.createdAt.toISOString(),
        updatedAt: campaign.updatedAt.toISOString(),
        segment: campaign.segment,
        segments:
          campaign.targetSegments.length > 0
            ? campaign.targetSegments.map((target) => target.segment)
            : campaign.segment
              ? [campaign.segment]
              : [],
        location: campaign.location,
        template: campaign.template,
      },
      stats,
      recentMessages: campaign.messages.map((message) => ({
        id: message.id,
        channel: message.channel,
        direction: message.direction,
        status: message.status,
        toAddress: message.toAddress,
        toName: message.toName,
        sentAt: message.sentAt?.toISOString() || null,
        deliveredAt: message.deliveredAt?.toISOString() || null,
        openedAt: message.openedAt?.toISOString() || null,
        clickedAt: message.clickedAt?.toISOString() || null,
        failedReason: message.failedReason,
        createdAt: message.createdAt.toISOString(),
      })),
    })
  } catch (error) {
    console.error("Mobile marketing campaign detail error:", error)
    return NextResponse.json({ error: "Failed to load campaign detail" }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const auth = await resolveOwnerStudio(request)
    if ("error" in auth) {
      return auth.error
    }

    const payload = await request.json().catch(() => null)
    const action = payload?.action
    if (action !== "cancel") {
      return NextResponse.json({ error: "Invalid action. Use cancel." }, { status: 400 })
    }

    const { campaignId } = await params
    const campaign = await db.campaign.findFirst({
      where: {
        id: campaignId,
        studioId: auth.studio.id,
      },
      select: {
        id: true,
        status: true,
        updatedAt: true,
      },
    })

    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    }

    const transition = resolveCampaignStatusTransition(campaign.status, action)
    if ("error" in transition) {
      return NextResponse.json({ error: transition.error }, { status: 400 })
    }

    if (campaign.status === transition.status) {
      return NextResponse.json({
        success: true,
        campaign: {
          id: campaign.id,
          status: campaign.status,
          updatedAt: campaign.updatedAt.toISOString(),
        },
      })
    }

    const cancellation = await cancelCampaignDeliveries(
      campaign.id,
      auth.studio.id,
      "Campaign cancelled from the mobile app"
    )
    if (!cancellation.cancelled) {
      return NextResponse.json(
        { error: "Campaign could not be cancelled because its status changed." },
        { status: 409 }
      )
    }

    const updatedCampaign = await db.campaign.findUniqueOrThrow({
      where: { id: campaign.id },
      select: {
        id: true,
        status: true,
        updatedAt: true,
      },
    })

    return NextResponse.json({
      success: true,
      campaign: {
        id: updatedCampaign.id,
        status: updatedCampaign.status,
        updatedAt: updatedCampaign.updatedAt.toISOString(),
      },
    })
  } catch (error) {
    console.error("Mobile marketing campaign status update error:", error)
    return NextResponse.json({ error: "Failed to update campaign status" }, { status: 500 })
  }
}
