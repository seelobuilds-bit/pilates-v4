import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { isClassFlowsFeatureEnabled } from "@/lib/class-flows/access"
import { getSession } from "@/lib/session"
import { signClassFlowMediaLinks, withClassFlowPlaybackLinks } from "@/lib/class-flows/media-links"
import { publicTeacherSelect } from "@/lib/teacher-public-select"

// GET - Fetch single content item
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ contentId: string }> }
) {
  const session = await getSession()
  const { contentId } = await params

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  if (session.user.role !== "OWNER" && session.user.role !== "TEACHER") {
    return NextResponse.json({ error: "Class flows are only available to studio teams" }, { status: 403 })
  }

  try {
    if (!(await isClassFlowsFeatureEnabled(session.user.studioId))) {
      return NextResponse.json({ error: "Class flows are not available" }, { status: 404 })
    }

    const content = await db.classFlowContent.findUnique({
      where: { id: contentId },
      include: {
        category: true,
        createdByTeacher: { select: publicTeacherSelect },
      }
    })

    if (!content || content.category.studioId !== session.user.studioId || !content.category.isActive) {
      return NextResponse.json({ error: "Content not found" }, { status: 404 })
    }

    // Get teacher's progress if applicable
    let progress = null
    if (session.user.teacherId) {
      progress = await db.classFlowProgress.findUnique({
        where: {
          contentId_teacherId: {
            contentId,
            teacherId: session.user.teacherId
          }
        }
      })
    }

    // Get related content from same category
    const related = await db.classFlowContent.findMany({
      where: {
        categoryId: content.categoryId,
        id: { not: contentId },
        isPublished: true,
        category: {
          studioId: session.user.studioId,
          isActive: true,
        },
      },
      include: {
        createdByTeacher: { select: publicTeacherSelect },
      },
      take: 4
    })

    const mediaLinks = await signClassFlowMediaLinks(session.user.studioId, [content, ...related])

    return NextResponse.json({
      content: withClassFlowPlaybackLinks(content, mediaLinks),
      progress,
      related: related.map((item) => withClassFlowPlaybackLinks(item, mediaLinks)),
    })
  } catch (error) {
    console.error("Failed to fetch content:", error)
    return NextResponse.json({ error: "Failed to fetch content" }, { status: 500 })
  }
}




















