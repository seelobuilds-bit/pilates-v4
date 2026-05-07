import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { clampClassFlowProgress, isClassFlowsFeatureEnabled } from "@/lib/class-flows/access"
import { getSession } from "@/lib/session"

// POST - Update progress on content
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ contentId: string }> }
) {
  const session = await getSession()
  const { contentId } = await params

  if (!session?.user?.teacherId || !session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized - Teachers only" }, { status: 401 })
  }

  try {
    if (!(await isClassFlowsFeatureEnabled(session.user.studioId))) {
      return NextResponse.json({ error: "Class flows are not available" }, { status: 404 })
    }

    const content = await db.classFlowContent.findFirst({
      where: {
        id: contentId,
        isPublished: true,
        category: {
          studioId: session.user.studioId,
          isActive: true,
        },
      },
      select: { id: true },
    })

    if (!content) {
      return NextResponse.json({ error: "Content not found" }, { status: 404 })
    }

    const body = await request.json().catch(() => ({}))
    const progressPercent = clampClassFlowProgress(body.progressPercent)
    const isCompleted = typeof body.isCompleted === "boolean" ? body.isCompleted : undefined
    const notes =
      typeof body.notes === "string"
        ? body.notes
        : body.notes === null
          ? null
          : undefined

    const progress = await db.classFlowProgress.upsert({
      where: {
        contentId_teacherId: {
          contentId,
          teacherId: session.user.teacherId
        }
      },
      update: {
        lastViewedAt: new Date(),
        ...(progressPercent !== null && { progressPercent }),
        ...(isCompleted !== undefined && { 
          isCompleted,
          completedAt: isCompleted ? new Date() : null
        }),
        ...(notes !== undefined && { notes })
      },
      create: {
        contentId,
        teacherId: session.user.teacherId,
        studioId: session.user.studioId,
        progressPercent: progressPercent ?? (isCompleted ? 100 : 0),
        isCompleted: Boolean(isCompleted),
        completedAt: isCompleted ? new Date() : null,
        notes: notes || null
      }
    })

    return NextResponse.json(progress)
  } catch (error) {
    console.error("Failed to update progress:", error)
    return NextResponse.json({ error: "Failed to update progress" }, { status: 500 })
  }
}






















