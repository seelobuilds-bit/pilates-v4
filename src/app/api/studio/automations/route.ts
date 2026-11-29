import { getAutomationTriggerValidationError } from "@/lib/marketing/automation-variables"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import {
  fallbackAutomationStep,
  getStepValidationError,
  normalizeAutomationSteps,
  readStoredStepVariant,
  toPersistedStepPayload,
} from "@/lib/automation-chain"
import { Prisma } from "@prisma/client"
import { normalizeCreditsLowThreshold } from "@/lib/marketing/credits-low"
import { normalizeFillQuietClassesSettings } from "@/lib/marketing/fill-quiet-classes"
import { fillQuietClassesSaveError } from "@/lib/marketing/fill-quiet-classes-gate"
import {
  hasRepeatOnRejoinMarker,
  hasStopOnBookingMarker,
  hasStopOnReplyMarker,
  stripAutomationBodyMarkers,
  withAutomationBodyMarkers,
} from "@/lib/automation-metadata"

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

async function resolveFormTemplateForStudio(studioId: string, formTemplateId: unknown) {
  if (typeof formTemplateId !== "string" || !formTemplateId.trim()) return null

  return db.clientFormTemplate.findFirst({
    where: {
      id: formTemplateId.trim(),
      studioId,
      status: "PUBLISHED",
    },
    select: { id: true },
  })
}

async function resolveMessageTemplateForStudio(studioId: string, templateId: unknown, channel: unknown) {
  if (typeof templateId !== "string" || !templateId.trim()) return null

  return db.messageTemplate.findFirst({
    where: {
      id: templateId.trim(),
      studioId,
      type: channel === "SMS" ? "SMS" : "EMAIL",
    },
    select: { id: true },
  })
}

function normalizeReviewRequestFrequency(value: unknown) {
  if (value === undefined || value === null || value === "") return undefined

  const frequency = Math.round(Number(value))
  if (!Number.isFinite(frequency)) return undefined

  return Math.min(100, Math.max(1, frequency))
}

// GET - Fetch all automations for the studio
export async function GET() {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const automations = await db.automation.findMany({
      where: { studioId },
      orderBy: { createdAt: "desc" },
      include: {
        location: {
          select: { id: true, name: true },
        },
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
        template: {
          select: { id: true, name: true },
        },
        formTemplate: {
          select: { id: true, title: true, type: true },
        },
        steps: {
          orderBy: { stepOrder: "asc" },
          select: { id: true },
        },
        _count: {
          select: { messages: true },
        },
      },
    })

    return NextResponse.json({
      automations: automations.map((automation) => {
        const { steps, ...automationRecord } = automation
        return {
          ...automationRecord,
          segments:
            automation.targetSegments.length > 0
              ? automation.targetSegments.map((target) => target.segment)
              : automation.segment
                ? [automation.segment]
                : [],
          stepCount: steps.length || 1,
          body: stripAutomationBodyMarkers(automation.body),
          stopOnBooking: hasStopOnBookingMarker(automation.body),
          stopOnReply: hasStopOnReplyMarker(automation.body),
          repeatOnRejoin: hasRepeatOnRejoinMarker(automation.body),
          formTemplate: automation.formTemplate,
        }
      }),
    })
  } catch (error) {
    console.error("Error fetching automations:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// POST - Create a new automation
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
      trigger,
      channel, 
      subject, 
      body: messageBody, 
      htmlBody,
      triggerDelay,
      triggerDays,
      reminderHours,
      reviewRequestFrequency,
      creditsThreshold,
      fillClassSettings,
      locationId,
      segmentId,
      segmentIds,
      templateId,
      formTemplateId,
      steps: rawSteps,
      stopOnBooking,
      stopOnReply,
      repeatOnRejoin,
    } = body

    if (!name || !trigger) {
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

    const normalizedSteps = normalizeAutomationSteps(rawSteps)
    const fallbackStep =
      normalizedSteps.length === 0 && channel && messageBody
        ? fallbackAutomationStep({
            channel,
            subject: subject ?? null,
            body: messageBody,
            htmlBody: htmlBody ?? null,
            delayMinutes: triggerDelay || 0,
          })
        : null

    const steps = fallbackStep ? [fallbackStep] : normalizedSteps
    const stepError = getStepValidationError(steps)
    if (stepError) {
      return NextResponse.json({ error: stepError }, { status: 400 })
    }

    const triggerError = getAutomationTriggerValidationError({
      trigger: String(trigger),
      segmentCount: segments.length,
      steps,
    })
    if (triggerError) {
      return NextResponse.json({ error: triggerError }, { status: 400 })
    }
    const fillError = await fillQuietClassesSaveError({ studioId, trigger: String(trigger), steps })
    if (fillError) {
      return NextResponse.json({ error: fillError }, { status: 400 })
    }

    const resolvedFormTemplate = await resolveFormTemplateForStudio(studioId, formTemplateId)
    if (typeof formTemplateId === "string" && formTemplateId.trim() && !resolvedFormTemplate) {
      return NextResponse.json({ error: "Linked form must be a published template from this studio" }, { status: 404 })
    }
    if (resolvedFormTemplate) {
      const formsDisabledResponse = await requireStudioFeatureGate(studioId, "formsEnabled", "Forms & Waivers")
      if (formsDisabledResponse) return formsDisabledResponse
    }

    const firstStep = steps[0]
    const persistedSteps = toPersistedStepPayload(steps)
    const resolvedMessageTemplate = await resolveMessageTemplateForStudio(studioId, templateId, firstStep.channel)
    if (typeof templateId === "string" && templateId.trim() && !resolvedMessageTemplate) {
      return NextResponse.json({ error: "Template was not found" }, { status: 404 })
    }

    const created = await db.automation.create({
      data: {
        studioId,
        name,
        trigger,
        channel: firstStep.channel,
        subject: firstStep.subject,
        body: withAutomationBodyMarkers({
          body: firstStep.body,
          stopOnBooking: Boolean(stopOnBooking),
          stopOnReply: Boolean(stopOnReply),
          repeatOnRejoin: trigger === "SEGMENT_JOINED" && repeatOnRejoin === true,
        }),
        htmlBody: firstStep.htmlBody,
        triggerDelay: firstStep.delayMinutes,
        triggerDays,
        reminderHours,
        reviewRequestFrequency: normalizeReviewRequestFrequency(reviewRequestFrequency),
        creditsThreshold: trigger === "CREDITS_LOW" ? normalizeCreditsLowThreshold(creditsThreshold) : null,
        ...(trigger === "FILL_QUIET_CLASSES"
          ? { fillClassSettings: normalizeFillQuietClassesSettings(fillClassSettings) }
          : {}),
        locationId: locationId || null,
        segmentId: segments[0]?.id || null,
        templateId: resolvedMessageTemplate?.id || null,
        formTemplateId: resolvedFormTemplate?.id || null,
        status: "DRAFT",
        targetSegments: {
          create: segments.map((segment) => ({
            segmentId: segment.id,
          })),
        },
        steps: {
          create: persistedSteps.map((step) => ({
            stepId: step.id,
            stepOrder: step.order,
            channel: step.channel,
            subject: step.subject,
            body: step.body,
            htmlBody: step.htmlBody,
            delayMinutes: step.delayMinutes,
            variantB: step.variantB ?? Prisma.DbNull,
          })),
        },
      },
      include: {
        location: true,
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
        template: true,
        formTemplate: {
          select: { id: true, title: true, type: true },
        },
        steps: {
          orderBy: { stepOrder: "asc" },
        },
      },
    })

    return NextResponse.json({
      automation: {
        ...created,
        segments:
          created.targetSegments.length > 0
            ? created.targetSegments.map((target) => target.segment)
            : created.segment
              ? [created.segment]
              : [],
        steps: created.steps.map((step) => ({
          id: step.stepId,
          order: step.stepOrder,
          channel: step.channel,
          subject: step.subject,
          body: step.body,
          htmlBody: step.htmlBody,
          delayMinutes: step.delayMinutes,
          variantB: readStoredStepVariant(step.variantB, step.channel),
        })),
        body: stripAutomationBodyMarkers(created.body),
        stopOnBooking: hasStopOnBookingMarker(created.body),
        stopOnReply: hasStopOnReplyMarker(created.body),
        repeatOnRejoin: hasRepeatOnRejoinMarker(created.body),
        formTemplate: created.formTemplate,
      },
      chainCount: persistedSteps.length,
      chainIds: [created.id],
    })
  } catch (error) {
    console.error("Error creating automation:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
