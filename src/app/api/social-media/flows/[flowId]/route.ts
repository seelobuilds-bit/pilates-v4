import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"

function buildAccountScope(user: { studioId: string; teacherId?: string | null }) {
  if (user.teacherId) {
    return {
      OR: [
        { studioId: user.studioId },
        { teacherId: user.teacherId },
      ],
    }
  }

  return {
    OR: [
      { studioId: user.studioId },
      { teacher: { studioId: user.studioId } },
    ],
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

  try {
    const { flowId } = await params
    const body = await request.json().catch(() => null)
    const nextIsActive = body?.isActive

    if (typeof nextIsActive !== "boolean") {
      return NextResponse.json({ error: "isActive must be a boolean" }, { status: 400 })
    }

    const flow = await db.socialMediaFlow.findFirst({
      where: {
        id: flowId,
        account: buildAccountScope({
          studioId: session.user.studioId,
          teacherId: session.user.teacherId,
        }),
      },
      select: {
        id: true,
        isActive: true,
        updatedAt: true,
      },
    })

    if (!flow) {
      return NextResponse.json({ error: "Flow not found" }, { status: 404 })
    }

    if (flow.isActive === nextIsActive) {
      return NextResponse.json({
        success: true,
        flow: {
          id: flow.id,
          isActive: flow.isActive,
          updatedAt: flow.updatedAt,
        },
      })
    }

    const updatedFlow = await db.socialMediaFlow.update({
      where: { id: flow.id },
      data: { isActive: nextIsActive },
      select: {
        id: true,
        isActive: true,
        updatedAt: true,
      },
    })

    return NextResponse.json({
      success: true,
      flow: updatedFlow,
    })
  } catch (error) {
    console.error("Failed to update flow:", error)
    return NextResponse.json({ error: "Failed to update flow" }, { status: 500 })
  }
}
