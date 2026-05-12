import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildSocialAccountScope, buildSocialFlowScope } from "@/lib/social/access"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"

const publicFlowAccountSelect = {
  id: true,
  platform: true,
  username: true,
  displayName: true,
  profilePicture: true,
  followerCount: true,
  isActive: true,
  studioId: true,
  teacherId: true,
} as const

function serializeAccountOwnerType<T extends { teacherId: string | null }>(item: T) {
  return {
    ...item,
    ownerType: item.teacherId ? "TEACHER" : "STUDIO",
  }
}

function withEventCountFallback<
  T extends {
    totalTriggered: number
    _count?: { events?: number }
  }
>(flow: T) {
  return {
    ...flow,
    _count: {
      ...flow._count,
      events: Math.max(flow._count?.events || 0, flow.totalTriggered || 0),
    },
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ flowId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const disabledResponse = await requireSocialFeatureGate(session.user.studioId)
  if (disabledResponse) return disabledResponse

  try {
    const { flowId } = await params
    const body = await request.json().catch(() => null)

    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid flow update payload" }, { status: 400 })
    }

    const flow = await db.socialMediaFlow.findFirst({
      where: buildSocialFlowScope({
        studioId: session.user.studioId,
        teacherId: session.user.teacherId,
        flowId,
      }),
      select: {
        id: true,
        accountId: true,
        isActive: true,
      },
    })

    if (!flow) {
      return NextResponse.json({ error: "Flow not found" }, { status: 404 })
    }

    const updateData: Record<string, unknown> = {}

    if (typeof body.isActive === "boolean") {
      updateData.isActive = body.isActive
    }

    if (typeof body.name === "string") {
      const name = body.name.trim()
      if (!name) {
        return NextResponse.json({ error: "Flow name is required" }, { status: 400 })
      }
      updateData.name = name
    }

    if (typeof body.description === "string" || body.description === null) {
      updateData.description =
        typeof body.description === "string" ? body.description.trim() || null : null
    }

    if (typeof body.triggerType === "string" && body.triggerType.trim()) {
      updateData.triggerType = body.triggerType
    }

    if (Array.isArray(body.triggerKeywords)) {
      updateData.triggerKeywords = body.triggerKeywords
        .map((item: unknown) => String(item || "").trim())
        .filter(Boolean)
    }

    if (typeof body.responseMessage === "string") {
      const responseMessage = body.responseMessage.trim()
      if (!responseMessage) {
        return NextResponse.json({ error: "Response message is required" }, { status: 400 })
      }
      updateData.responseMessage = responseMessage
    }

    if (Array.isArray(body.followUpMessages)) {
      const followUpMessages = body.followUpMessages
        .map((item: unknown) => {
          const record = item as { message?: unknown; delayMinutes?: unknown }
          const message = String(record?.message || "").trim()
          const delayMinutes = Math.max(0, Number(record?.delayMinutes) || 0)
          return message ? { message, delayMinutes } : null
        })
        .filter(
          (item: { message: string; delayMinutes: number } | null): item is { message: string; delayMinutes: number } =>
            Boolean(item)
        )
      updateData.followUpMessages =
        followUpMessages.length > 0 ? JSON.stringify(followUpMessages) : null
    }

    if (typeof body.includeBookingLink === "boolean") {
      updateData.includeBookingLink = body.includeBookingLink
    }

    if (typeof body.bookingMessage === "string" || body.bookingMessage === null) {
      updateData.bookingMessage =
        typeof body.bookingMessage === "string" ? body.bookingMessage.trim() || null : null
    }

    if (typeof body.accountId === "string" && body.accountId.trim() && body.accountId !== flow.accountId) {
      const nextAccount = await db.socialMediaAccount.findFirst({
        where: {
          id: body.accountId,
          ...buildSocialAccountScope({
            studioId: session.user.studioId,
            teacherId: session.user.teacherId,
          }),
          isActive: true,
        },
        select: { id: true },
      })

      if (!nextAccount) {
        return NextResponse.json({ error: "Selected account is not available" }, { status: 400 })
      }

      updateData.accountId = nextAccount.id
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: "No changes provided" }, { status: 400 })
    }

    const updatedFlow = await db.socialMediaFlow.update({
      where: { id: flow.id },
      data: updateData,
      include: {
        account: {
          select: publicFlowAccountSelect,
        },
        trackingLinks: true,
        _count: {
          select: { events: true },
        },
      },
    })

    return NextResponse.json({
      success: true,
      flow: withEventCountFallback({
        ...updatedFlow,
        account: serializeAccountOwnerType(updatedFlow.account),
      }),
    })
  } catch (error) {
    console.error("Failed to update flow:", error)
    return NextResponse.json({ error: "Failed to update flow" }, { status: 500 })
  }
}
