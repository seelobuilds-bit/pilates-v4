import { NextRequest, NextResponse } from "next/server"
import { AutomationTrigger, MessageChannel } from "@prisma/client"
import { fallbackAutomationStep, toPersistedStepPayload } from "@/lib/automation-chain"
import { withAutomationBodyMarkers } from "@/lib/automation-metadata"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import {
  normalizeMarketingSegmentIds,
  resolveTargetAllForSegmentSelection,
} from "@/lib/marketing/segment-selection"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"

function buildSearchWhere(search: string) {
  const normalized = search.trim()
  if (!normalized) {
    return undefined
  }

  return {
    name: { contains: normalized, mode: "insensitive" as const },
  }
}

const VALID_AUTOMATION_TRIGGERS = new Set<AutomationTrigger>([
  "REVIEW_REQUEST",
  "WELCOME",
  "CLASS_REMINDER",
  "CLASS_FOLLOWUP",
  "BOOKING_CONFIRMED",
  "BOOKING_CANCELLED",
  "CLIENT_INACTIVE",
  "BIRTHDAY",
  "MEMBERSHIP_EXPIRING",
  "SIGNUP_NO_BOOKING",
  "SEGMENT_JOINED",
])

type OwnerStudio = {
  id: string
  name: string
  subdomain: string
  primaryColor: string | null
  currency: string | null
}

function parseChannel(input: unknown): MessageChannel | null {
  const value = String(input || "").trim().toUpperCase()
  if (value === "EMAIL" || value === "SMS") {
    return value
  }
  return null
}

function parseScheduledAt(input: unknown): Date | null {
  if (!input || typeof input !== "string") return null
  const parsed = new Date(input)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed
}

function parseTrigger(input: unknown): AutomationTrigger | null {
  const value = String(input || "").trim().toUpperCase()
  if (VALID_AUTOMATION_TRIGGERS.has(value as AutomationTrigger)) {
    return value as AutomationTrigger
  }
  return null
}

function normalizeDelayMinutes(input: unknown) {
  const parsed = Number(input)
  if (!Number.isFinite(parsed)) return 0
  return Math.min(10080, Math.max(0, Math.round(parsed)))
}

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

async function resolveOwnerStudio(request: NextRequest): Promise<{ studio: OwnerStudio } | { error: NextResponse }> {
  const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
  if (!auth.ok) {
    if (auth.reason === "missing_token") {
      return { error: NextResponse.json({ error: "Missing bearer token" }, { status: 401 }) }
    }
    if (auth.reason === "invalid_token") {
      return { error: NextResponse.json({ error: "Invalid token" }, { status: 401 }) }
    }
    return { error: NextResponse.json({ error: "Studio not found" }, { status: 401 }) }
  }

  const decoded = auth.decoded

  if (decoded.role !== "OWNER") {
    return { error: NextResponse.json({ error: "Marketing is available for studio owner accounts only" }, { status: 403 }) }
  }

  const disabledResponse = await requireStudioFeatureGate(auth.studio.id, "marketingEnabled", "Marketing")
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  return {
    studio: toMobileStudioSummary(auth.studio),
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveOwnerStudio(request)
    if ("error" in auth) {
      return auth.error
    }

    const studioSummary = auth.studio

    const search = String(request.nextUrl.searchParams.get("search") || "")
    const searchWhere = buildSearchWhere(search)

    const campaignWhere = {
      studioId: studioSummary.id,
      ...(searchWhere || {}),
    }

    const automationWhere = {
      studioId: studioSummary.id,
      ...(searchWhere || {}),
    }

    const [campaigns, automations, campaignCounts, automationCounts] = await Promise.all([
      db.campaign.findMany({
        where: campaignWhere,
        select: {
          id: true,
          name: true,
          channel: true,
          status: true,
          scheduledAt: true,
          sentAt: true,
          totalRecipients: true,
          sentCount: true,
          deliveredCount: true,
          openedCount: true,
          clickedCount: true,
          failedCount: true,
          createdAt: true,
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
        },
        orderBy: [{ createdAt: "desc" }],
        take: 20,
      }),
      db.automation.findMany({
        where: automationWhere,
        select: {
          id: true,
          name: true,
          trigger: true,
          channel: true,
          status: true,
          totalSent: true,
          totalDelivered: true,
          totalOpened: true,
          totalClicked: true,
          updatedAt: true,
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
          _count: {
            select: {
              steps: true,
            },
          },
        },
        orderBy: [{ updatedAt: "desc" }],
        take: 20,
      }),
      Promise.all([
        db.campaign.count({ where: { studioId: studioSummary.id } }),
        db.campaign.count({ where: { studioId: studioSummary.id, status: "SCHEDULED" } }),
        db.campaign.count({ where: { studioId: studioSummary.id, status: "SENT" } }),
      ]),
      Promise.all([
        db.automation.count({ where: { studioId: studioSummary.id } }),
        db.automation.count({ where: { studioId: studioSummary.id, status: "ACTIVE" } }),
        db.automation.count({ where: { studioId: studioSummary.id, status: "DRAFT" } }),
      ]),
    ])

    return NextResponse.json({
      role: "OWNER",
      studio: studioSummary,
      filters: {
        search,
      },
      stats: {
        campaignsTotal: campaignCounts[0],
        campaignsScheduled: campaignCounts[1],
        campaignsSent: campaignCounts[2],
        automationsTotal: automationCounts[0],
        automationsActive: automationCounts[1],
        automationsDraft: automationCounts[2],
      },
      campaigns: campaigns.map((campaign) => ({
        id: campaign.id,
        name: campaign.name,
        channel: campaign.channel,
        status: campaign.status,
        scheduledAt: campaign.scheduledAt ? campaign.scheduledAt.toISOString() : null,
        sentAt: campaign.sentAt ? campaign.sentAt.toISOString() : null,
        totalRecipients: campaign.totalRecipients,
        sentCount: campaign.sentCount,
        deliveredCount: campaign.deliveredCount,
        openedCount: campaign.openedCount,
        clickedCount: campaign.clickedCount,
        failedCount: campaign.failedCount,
        createdAt: campaign.createdAt.toISOString(),
        segments:
          campaign.targetSegments.length > 0
            ? campaign.targetSegments.map((target) => target.segment)
            : campaign.segment
              ? [campaign.segment]
              : [],
      })),
      automations: automations.map((automation) => ({
        id: automation.id,
        name: automation.name,
        trigger: automation.trigger,
        channel: automation.channel,
        status: automation.status,
        totalSent: automation.totalSent,
        totalDelivered: automation.totalDelivered,
        totalOpened: automation.totalOpened,
        totalClicked: automation.totalClicked,
        stepCount: automation._count.steps,
        updatedAt: automation.updatedAt.toISOString(),
        segments:
          automation.targetSegments.length > 0
            ? automation.targetSegments.map((target) => target.segment)
            : automation.segment
              ? [automation.segment]
              : [],
      })),
    })
  } catch (error) {
    console.error("Mobile marketing error:", error)
    return NextResponse.json({ error: "Failed to load marketing" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveOwnerStudio(request)
    if ("error" in auth) {
      return auth.error
    }

    const payload = await request.json().catch(() => null)
    const action = String(payload?.action || "")

    if (action === "createCampaign") {
      const campaign = payload?.campaign || {}
      const name = String(campaign.name || "").trim()
      const channel = parseChannel(campaign.channel)
      const messageBody = String(campaign.body || "").trim()
      const subjectRaw = String(campaign.subject || "").trim()
      const subject = subjectRaw.length ? subjectRaw : null
      const scheduledAt = campaign.scheduledAt ? parseScheduledAt(campaign.scheduledAt) : null
      const normalizedSegmentIds = normalizeMarketingSegmentIds({
        segmentId: campaign.segmentId,
        segmentIds: campaign.segmentIds,
      })

      if (!name || !channel || !messageBody) {
        return NextResponse.json({ error: "Campaign name, channel, and body are required." }, { status: 400 })
      }

      if (campaign.scheduledAt && !scheduledAt) {
        return NextResponse.json({ error: "Invalid scheduled date." }, { status: 400 })
      }

      if (channel === "EMAIL" && !subject) {
        return NextResponse.json({ error: "Email campaigns require a subject." }, { status: 400 })
      }

      const segments = await resolveSegmentsForStudio(auth.studio.id, normalizedSegmentIds)
      if (normalizedSegmentIds.length !== segments.length) {
        return NextResponse.json({ error: "One or more segments were not found" }, { status: 404 })
      }

      const createdCampaign = await db.campaign.create({
        data: {
          studioId: auth.studio.id,
          name,
          channel,
          subject,
          body: messageBody,
          targetAll: resolveTargetAllForSegmentSelection({
            explicitTargetAll: campaign.targetAll,
            segmentIds: normalizedSegmentIds,
          }),
          segmentId: segments[0]?.id || null,
          scheduledAt,
          // A schedule is armed only by the explicit web launch action, which
          // materializes the durable delivery ledger. Mobile draft creation must
          // not claim to be scheduled when no deliveries exist.
          status: "DRAFT",
          targetSegments: {
            create: segments.map((segment) => ({
              segmentId: segment.id,
            })),
          },
        },
        select: {
          id: true,
          name: true,
          channel: true,
          status: true,
          scheduledAt: true,
          sentAt: true,
          totalRecipients: true,
          sentCount: true,
          deliveredCount: true,
          openedCount: true,
          clickedCount: true,
          failedCount: true,
          createdAt: true,
          targetAll: true,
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
        },
      })

      return NextResponse.json({
        success: true,
        campaign: {
          id: createdCampaign.id,
          name: createdCampaign.name,
          channel: createdCampaign.channel,
          status: createdCampaign.status,
          scheduledAt: createdCampaign.scheduledAt ? createdCampaign.scheduledAt.toISOString() : null,
          sentAt: createdCampaign.sentAt ? createdCampaign.sentAt.toISOString() : null,
          totalRecipients: createdCampaign.totalRecipients,
          sentCount: createdCampaign.sentCount,
          deliveredCount: createdCampaign.deliveredCount,
          openedCount: createdCampaign.openedCount,
          clickedCount: createdCampaign.clickedCount,
          failedCount: createdCampaign.failedCount,
          targetAll: createdCampaign.targetAll,
          segments:
            createdCampaign.targetSegments.length > 0
              ? createdCampaign.targetSegments.map((target) => target.segment)
              : createdCampaign.segment
                ? [createdCampaign.segment]
                : [],
          createdAt: createdCampaign.createdAt.toISOString(),
        },
      })
    }

    if (action === "createAutomation") {
      const automation = payload?.automation || {}
      const name = String(automation.name || "").trim()
      const trigger = parseTrigger(automation.trigger)
      const channel = parseChannel(automation.channel)
      const messageBody = String(automation.body || "").trim()
      const subjectRaw = String(automation.subject || "").trim()
      const subject = subjectRaw.length ? subjectRaw : null
      const delayMinutes = normalizeDelayMinutes(automation.delayMinutes)
      const stopOnBooking = Boolean(automation.stopOnBooking)
      const stopOnReply = Boolean(automation.stopOnReply)
      const normalizedSegmentIds = normalizeMarketingSegmentIds({
        segmentId: automation.segmentId,
        segmentIds: automation.segmentIds,
      })

      if (!name || !trigger || !channel || !messageBody) {
        return NextResponse.json(
          { error: "Automation name, trigger, channel, and body are required." },
          { status: 400 }
        )
      }

      if (channel === "EMAIL" && !subject) {
        return NextResponse.json({ error: "Email automations require a subject." }, { status: 400 })
      }

      const segments = await resolveSegmentsForStudio(auth.studio.id, normalizedSegmentIds)
      if (normalizedSegmentIds.length !== segments.length) {
        return NextResponse.json({ error: "One or more segments were not found" }, { status: 404 })
      }

      const step = fallbackAutomationStep({
        channel,
        subject,
        body: messageBody,
        htmlBody: null,
        delayMinutes,
      })
      const persistedStep = toPersistedStepPayload([step])[0]

      const createdAutomation = await db.automation.create({
        data: {
          studioId: auth.studio.id,
          name,
          trigger,
          channel,
          subject,
          body: withAutomationBodyMarkers({
            body: messageBody,
            stopOnBooking,
            stopOnReply,
          }),
          triggerDelay: delayMinutes,
          segmentId: segments[0]?.id || null,
          status: "DRAFT",
          targetSegments: {
            create: segments.map((segment) => ({
              segmentId: segment.id,
            })),
          },
          steps: {
            create: {
              stepId: persistedStep.id,
              stepOrder: persistedStep.order,
              channel: persistedStep.channel,
              subject: persistedStep.subject,
              body: persistedStep.body,
              htmlBody: persistedStep.htmlBody,
              delayMinutes: persistedStep.delayMinutes,
            },
          },
        },
        select: {
          id: true,
          name: true,
          trigger: true,
          channel: true,
          status: true,
          totalSent: true,
          totalDelivered: true,
          totalOpened: true,
          totalClicked: true,
          updatedAt: true,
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
          _count: {
            select: {
              steps: true,
            },
          },
        },
      })

      return NextResponse.json({
        success: true,
        automation: {
          id: createdAutomation.id,
          name: createdAutomation.name,
          trigger: createdAutomation.trigger,
          channel: createdAutomation.channel,
          status: createdAutomation.status,
          totalSent: createdAutomation.totalSent,
          totalDelivered: createdAutomation.totalDelivered,
          totalOpened: createdAutomation.totalOpened,
          totalClicked: createdAutomation.totalClicked,
          segments:
            createdAutomation.targetSegments.length > 0
              ? createdAutomation.targetSegments.map((target) => target.segment)
              : createdAutomation.segment
                ? [createdAutomation.segment]
                : [],
          stepCount: createdAutomation._count.steps,
          stopOnBooking,
          stopOnReply,
          updatedAt: createdAutomation.updatedAt.toISOString(),
        },
      })
    }

    return NextResponse.json({ error: "Invalid action." }, { status: 400 })
  } catch (error) {
    console.error("Mobile marketing mutation error:", error)
    return NextResponse.json({ error: "Failed to update marketing" }, { status: 500 })
  }
}
