import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"

async function resolveCommentAccess(moduleId: string) {
  const session = await getSession()
  if (!session?.user?.studioId) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  if (session.user.role !== "OWNER" && session.user.role !== "TEACHER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 403 }) }
  }

  const disabledResponse = await requireSocialFeatureGate(session.user.studioId)
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  const trainingModule = await db.socialTrainingModule.findFirst({
    where: {
      id: moduleId,
      isPublished: true,
    },
    select: {
      id: true,
    },
  })

  if (!trainingModule) {
    return { error: NextResponse.json({ error: "Module not found" }, { status: 404 }) }
  }

  return { session, studioId: session.user.studioId, moduleId }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ moduleId: string }> }
) {
  const { moduleId } = await params
  const auth = await resolveCommentAccess(moduleId)
  if ("error" in auth) {
    return auth.error
  }

  try {
    const comments = await db.socialTrainingModuleComment.findMany({
      where: {
        studioId: auth.studioId,
        moduleId: auth.moduleId,
      },
      orderBy: { createdAt: "asc" },
      take: 40,
    })

    return NextResponse.json({
      comments: comments.map((comment) => ({
        id: comment.id,
        content: comment.content,
        authorName: comment.authorName,
        authorRole: comment.authorRole,
        createdAt: comment.createdAt,
      })),
    })
  } catch (error) {
    console.error("Failed to fetch training comments:", error)
    return NextResponse.json({ error: "Failed to fetch comments" }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ moduleId: string }> }
) {
  const { moduleId } = await params
  const auth = await resolveCommentAccess(moduleId)
  if ("error" in auth) {
    return auth.error
  }

  try {
    const studioName = auth.session.user.studioName?.trim() || "Current Studio"
    const teacherFirstName = auth.session.user.firstName?.trim() || "Teacher"
    const body = await request.json().catch(() => null)
    const content = typeof body?.content === "string" ? body.content.trim() : ""

    if (!content) {
      return NextResponse.json({ error: "Comment content is required" }, { status: 400 })
    }

    const session = auth.session
    const comment = await db.socialTrainingModuleComment.create({
      data: {
        studioId: auth.studioId,
        moduleId: auth.moduleId,
        content,
        authorName:
          session.user.role === "TEACHER"
            ? `${studioName} • ${teacherFirstName}`
            : studioName,
        authorRole: session.user.role === "TEACHER" ? "Teacher" : "Studio owner",
        ...(session.user.role === "TEACHER"
          ? { teacherId: session.user.teacherId || undefined }
          : { userId: session.user.id || undefined }),
      },
      select: {
        id: true,
        content: true,
        authorName: true,
        authorRole: true,
        createdAt: true,
      },
    })

    return NextResponse.json({ comment })
  } catch (error) {
    console.error("Failed to create training comment:", error)
    return NextResponse.json({ error: "Failed to create comment" }, { status: 500 })
  }
}
