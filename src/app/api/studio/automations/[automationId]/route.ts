import { getAutomationTriggerValidationError } from "@/lib/marketing/automation-variables"
import { loadEmailLinkClickSummary } from "@/lib/marketing/email-link-clicks"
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
import { FILL_QUIET_CLASSES_OFF_ERROR, fillQuietClassesSaveError, isFillQuietClassesAvailable } from "@/lib/marketing/fill-quiet-classes-gate"
import {
  hasRepeatOnRejoinMarker,
  hasStopOnBookingMarker,
  hasStopOnReplyMarker,
  stripAutomationBodyMarkers,
  withAutomationBodyMarkers,
} from "@/lib/automation-metadata"
import {
  cancelPendingAutomationJobsForAutomation,
  syncAutomationJobsForAutomation,
} from "@/lib/automation-jobs"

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

// GET - Fetch a specific automation
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ automationId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse
    const { automationId } = await params

    const automation = await db.automation.findFirst({
      where: { id: automationId, studioId },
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
        // The last 100 sent emails used to ride along here (about 250 KB) though the page never
        // shows them; who got the email is on the People list, loaded a page at a time.
      },
    })

    if (!automation) {
      return NextResponse.json({ error: "Automation not found" }, { status: 404 })
    }

    return NextResponse.json({
      automation: {
        ...automation,
        segments:
          automation.targetSegments.length > 0
            ? automation.targetSegments.map((target) => target.segment)
            : automation.segment
              ? [automation.segment]
              : [],
        steps:
          automation.steps.length > 0
            ? automation.steps.map((step) => ({
                id: step.stepId,
                order: step.stepOrder,
                channel: step.channel,
                subject: step.subject,
                body: step.body,
                htmlBody: step.htmlBody,
                delayMinutes: step.delayMinutes,
                variantB: readStoredStepVariant(step.variantB, step.channel),
              }))
            : [],
        body: stripAutomationBodyMarkers(automation.body),
        stopOnBooking: hasStopOnBookingMarker(automation.body),
        stopOnReply: hasStopOnReplyMarker(automation.body),
        repeatOnRejoin: hasRepeatOnRejoinMarker(automation.body),
        formTemplate: automation.formTemplate,
        linkClicks: automation.totalClicked > 0 ? await loadEmailLinkClickSummary({ automationId: automation.id }) : [],
      },
    })
  } catch (error) {
    console.error("Error fetching automation:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// PATCH - Update an automation
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ automationId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse
    const { automationId } = await params
    const body = await request.json()

    const existingAutomation = await db.automation.findFirst({
      where: { id: automationId, studioId },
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
        steps: {
          orderBy: { stepOrder: "asc" },
        },
      },
    })

    if (!existingAutomation) {
      return NextResponse.json({ error: "Automation not found" }, { status: 404 })
    }

    const normalizedSteps = normalizeAutomationSteps(body.steps)
    const fallbackStep =
      normalizedSteps.length === 0 && body.channel && body.body
        ? fallbackAutomationStep({
            channel: body.channel,
            subject: body.subject ?? null,
            body: body.body,
            htmlBody: body.htmlBody ?? null,
            delayMinutes: body.triggerDelay || 0,
          })
        : null

    const existingSteps = existingAutomation.steps.map((step) => ({
      id: step.stepId,
      order: step.stepOrder,
      channel: step.channel,
      subject: step.subject,
      body: step.body,
      htmlBody: step.htmlBody,
      delayMinutes: step.delayMinutes,
      variantB: readStoredStepVariant(step.variantB, step.channel),
    }))

    const requestedSteps = fallbackStep ? [fallbackStep] : normalizedSteps
    const shouldPreserveExistingTail =
      existingSteps.length > 1 &&
      requestedSteps.length === 1 &&
      body.replaceAllSteps !== true

    const steps = shouldPreserveExistingTail
      ? [
          {
            ...requestedSteps[0],
            id: existingSteps[0]?.id ?? requestedSteps[0].id,
            order: 0,
          },
          ...existingSteps.slice(1).map((step, index) => ({
            ...step,
            order: index + 1,
          })),
        ]
      : requestedSteps

    const stepError = getStepValidationError(steps)
    if (stepError) {
      return NextResponse.json({ error: stepError }, { status: 400 })
    }

    const firstStep = steps[0]
    const persistedSteps = toPersistedStepPayload(steps)
    const stopOnBooking =
      typeof body.stopOnBooking === "boolean" ? body.stopOnBooking : hasStopOnBookingMarker(existingAutomation.body)
    const stopOnReply =
      typeof body.stopOnReply === "boolean" ? body.stopOnReply : hasStopOnReplyMarker(existingAutomation.body)
    const nextTrigger = String(body.trigger || existingAutomation.trigger)
    const repeatOnRejoin =
      nextTrigger === "SEGMENT_JOINED" &&
      (typeof body.repeatOnRejoin === "boolean" ? body.repeatOnRejoin : hasRepeatOnRejoinMarker(existingAutomation.body))
    const normalizedSegmentIds = Array.isArray(body.segmentIds)
      ? body.segmentIds.filter((value: unknown): value is string => typeof value === "string" && value.trim().length > 0)
      : typeof body.segmentId === "string" && body.segmentId.trim().length > 0
        ? [body.segmentId]
        : existingAutomation.targetSegments.length > 0
          ? existingAutomation.targetSegments.map((target) => target.segment.id)
          : existingAutomation.segmentId
            ? [existingAutomation.segmentId]
            : []
    const segments = await resolveSegmentsForStudio(studioId, normalizedSegmentIds)
    if (normalizedSegmentIds.length !== segments.length) {
      return NextResponse.json({ error: "One or more segments were not found" }, { status: 404 })
    }
    const triggerError = getAutomationTriggerValidationError({
      trigger: String(body.trigger || existingAutomation.trigger),
      segmentCount: segments.length,
      steps,
    })
    if (triggerError) {
      return NextResponse.json({ error: triggerError }, { status: 400 })
    }
    const fillError = await fillQuietClassesSaveError({ studioId, trigger: nextTrigger, steps })
    if (fillError) {
      return NextResponse.json({ error: fillError }, { status: 400 })
    }
    const resolvedFormTemplate = await resolveFormTemplateForStudio(studioId, body.formTemplateId)
    if (typeof body.formTemplateId === "string" && body.formTemplateId.trim() && !resolvedFormTemplate) {
      return NextResponse.json({ error: "Linked form must be a published template from this studio" }, { status: 404 })
    }
    if (resolvedFormTemplate) {
      const formsDisabledResponse = await requireStudioFeatureGate(studioId, "formsEnabled", "Forms & Waivers")
      if (formsDisabledResponse) return formsDisabledResponse
    }
    const hasMessageTemplateField = Object.prototype.hasOwnProperty.call(body, "templateId")
    const resolvedMessageTemplate = hasMessageTemplateField
      ? await resolveMessageTemplateForStudio(studioId, body.templateId, firstStep.channel)
      : null
    if (typeof body.templateId === "string" && body.templateId.trim() && !resolvedMessageTemplate) {
      return NextResponse.json({ error: "Template was not found" }, { status: 404 })
    }
    // A "joins a group" automation pointed at different groups starts afresh:
    // people already in the new groups are recorded, not emailed.
    const previousSegmentIds = (
      existingAutomation.targetSegments.length > 0
        ? existingAutomation.targetSegments.map((target) => target.segment.id)
        : existingAutomation.segmentId
          ? [existingAutomation.segmentId]
          : []
    ).sort()
    const nextSegmentIds = segments.map((segment) => segment.id).sort()
    const watchesDifferentGroups =
      nextTrigger === "SEGMENT_JOINED" &&
      (existingAutomation.trigger !== "SEGMENT_JOINED" || previousSegmentIds.join(",") !== nextSegmentIds.join(","))

    await db.$transaction([
      db.automation.update({
        where: { id: automationId },
        data: {
          name: body.name,
          trigger: body.trigger,
          channel: firstStep.channel,
          subject: firstStep.subject,
          body: withAutomationBodyMarkers({
            body: firstStep.body,
            stopOnBooking,
            stopOnReply,
            repeatOnRejoin,
          }),
          htmlBody: firstStep.htmlBody,
          triggerDelay: firstStep.delayMinutes,
          triggerDays: body.triggerDays,
          reminderHours: body.reminderHours,
          reviewRequestFrequency: normalizeReviewRequestFrequency(body.reviewRequestFrequency),
          ...(nextTrigger === "CREDITS_LOW" ? { creditsThreshold: normalizeCreditsLowThreshold(body.creditsThreshold) } : {}),
          ...(nextTrigger === "FILL_QUIET_CLASSES" && body.fillClassSettings !== undefined
            ? { fillClassSettings: normalizeFillQuietClassesSettings(body.fillClassSettings) }
            : {}),
          locationId: body.locationId,
          segmentId: segments[0]?.id || null,
          ...(hasMessageTemplateField ? { templateId: resolvedMessageTemplate?.id || null } : {}),
          formTemplateId: resolvedFormTemplate?.id || null,
          status: body.status,
          // Pointed at different groups: start afresh in this same transaction, so the
          // next pass records who is already in them instead of emailing them.
          ...(watchesDifferentGroups ? { segmentSyncedAt: null } : {}),
        },
      }),
      db.automationSegmentTarget.deleteMany({
        where: { automationId },
      }),
      db.automationSegmentTarget.createMany({
        data: segments.map((segment) => ({
          automationId,
          segmentId: segment.id,
        })),
      }),
      db.automationStep.deleteMany({
        where: { automationId },
      }),
      db.automationStep.createMany({
        data: persistedSteps.map((step) => ({
          automationId,
          stepId: step.id,
          stepOrder: step.order,
          channel: step.channel,
          subject: step.subject,
          body: step.body,
          htmlBody: step.htmlBody,
          delayMinutes: step.delayMinutes,
          variantB: step.variantB ?? Prisma.DbNull,
        })),
      }),
    ])

    const automation = await db.automation.findUnique({
      where: { id: automationId },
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

    if (!automation) {
      return NextResponse.json({ error: "Automation not found" }, { status: 404 })
    }

    if (automation.status === "ACTIVE") {
      await syncAutomationJobsForAutomation(automationId)
    } else {
      await cancelPendingAutomationJobsForAutomation(automationId, "Automation updated while inactive")
    }

    return NextResponse.json({
      automation: {
        ...automation,
        segments:
          automation.targetSegments.length > 0
            ? automation.targetSegments.map((target) => target.segment)
            : automation.segment
              ? [automation.segment]
              : [],
        steps: automation.steps.map((step) => ({
          id: step.stepId,
          order: step.stepOrder,
          channel: step.channel,
          subject: step.subject,
          body: step.body,
          htmlBody: step.htmlBody,
          delayMinutes: step.delayMinutes,
          variantB: readStoredStepVariant(step.variantB, step.channel),
        })),
        body: stripAutomationBodyMarkers(automation.body),
        stopOnBooking: hasStopOnBookingMarker(automation.body),
        stopOnReply: hasStopOnReplyMarker(automation.body),
        repeatOnRejoin: hasRepeatOnRejoinMarker(automation.body),
        formTemplate: automation.formTemplate,
      },
    })
  } catch (error) {
    console.error("Error updating automation:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// DELETE - Delete an automation
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ automationId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse
    const { automationId } = await params

    const automation = await db.automation.findFirst({
      where: { id: automationId, studioId },
    })

    if (!automation) {
      return NextResponse.json({ error: "Automation not found" }, { status: 404 })
    }

    await db.automation.delete({
      where: { id: automationId },
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting automation:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// POST - Toggle automation active/paused
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ automationId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse
    const { automationId } = await params
    const body = await request.json()
    const { action } = body // "activate" or "pause"

    const automation = await db.automation.findFirst({
      where: { id: automationId, studioId },
    })

    if (!automation) {
      return NextResponse.json({ error: "Automation not found" }, { status: 404 })
    }

    let newStatus: "ACTIVE" | "PAUSED"
    if (action === "activate") {
      if (automation.trigger === "FILL_QUIET_CLASSES" && !(await isFillQuietClassesAvailable(studioId))) {
        return NextResponse.json({ error: FILL_QUIET_CLASSES_OFF_ERROR }, { status: 403 })
      }
      newStatus = "ACTIVE"
    } else if (action === "pause") {
      newStatus = "PAUSED"
    } else {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 })
    }

    const updated = await db.automation.update({
      where: { id: automationId },
      data: { status: newStatus },
    })

    if (newStatus === "ACTIVE") {
      await syncAutomationJobsForAutomation(automationId)
    } else {
      await cancelPendingAutomationJobsForAutomation(automationId, "Automation paused")
    }

    return NextResponse.json({ automation: updated })
  } catch (error) {
    console.error("Error toggling automation:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
