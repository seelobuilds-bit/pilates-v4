import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import {
  isClassFlowsFeatureEnabled,
  resolveClassFlowContributionAccess,
} from "@/lib/class-flows/access"
import { publicTeacherSelect } from "@/lib/teacher-public-select"
import { canChangeClassFlowContent } from "@/lib/class-flows/content-update"
import { signClassFlowMediaLinks, withClassFlowPlaybackLinks } from "@/lib/class-flows/media-links"

// GET - Fetch all class flow categories with content
export async function GET(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  if (session.user.role !== "OWNER" && session.user.role !== "TEACHER") {
    return NextResponse.json({ error: "Class flows are only available to studio teams" }, { status: 403 })
  }

  const searchParams = request.nextUrl.searchParams
  const categoryId = searchParams.get("categoryId")
  const type = searchParams.get("type")
  const difficulty = searchParams.get("difficulty")

  try {
    if (!(await isClassFlowsFeatureEnabled(session.user.studioId))) {
      return NextResponse.json({ error: "Class flows are not available" }, { status: 404 })
    }

    const permissions = await resolveClassFlowContributionAccess({
      studioId: session.user.studioId,
      role: session.user.role,
      teacherId: session.user.teacherId,
    })

    // Fetch categories with content
    const categories = await db.classFlowCategory.findMany({
      where: {
        isActive: true,
        studioId: session.user.studioId,
        ...(categoryId && { id: categoryId }),
      },
      include: {
        contents: {
          where: {
            isPublished: true,
            ...(type && { type: type as "VIDEO" | "PDF" | "ARTICLE" | "QUIZ" }),
            ...(difficulty && { difficulty: difficulty as "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT" })
          },
          include: {
            createdByTeacher: { select: publicTeacherSelect },
          },
          orderBy: { order: "asc" }
        },
        _count: {
          select: { contents: true }
        }
      },
      orderBy: { order: "asc" }
    })

    // If user is a teacher, include their progress
    let progress: Record<string, { isCompleted: boolean; progressPercent: number }> = {}
    
    if (session.user.teacherId) {
      const teacherProgress = await db.classFlowProgress.findMany({
        where: {
          teacherId: session.user.teacherId,
          studioId: session.user.studioId,
        }
      })
      
      progress = teacherProgress.reduce((acc, p) => {
        acc[p.contentId] = {
          isCompleted: p.isCompleted,
          progressPercent: p.progressPercent
        }
        return acc
      }, {} as Record<string, { isCompleted: boolean; progressPercent: number }>)
    }

    // Get featured content
    const featuredRows = await db.classFlowContent.findMany({
      where: {
        isPublished: true,
        isFeatured: true,
        category: {
          studioId: session.user.studioId,
          isActive: true,
        },
      },
      include: {
        category: true,
        createdByTeacher: { select: publicTeacherSelect },
      },
      take: 6
    })

    const mediaLinks = await signClassFlowMediaLinks(session.user.studioId, [
      ...categories.flatMap((category) => category.contents),
      ...featuredRows,
    ])

    const categoriesWithPermissions = categories.map((category) => ({
      ...category,
      contents: category.contents.map((content) => ({
        ...withClassFlowPlaybackLinks(content, mediaLinks),
        canEdit:
          session.user.role === "OWNER" ||
          (permissions.canContribute && canChangeClassFlowContent(session.user, content)),
      })),
    }))

    const featured = featuredRows.map((content) => ({
      ...withClassFlowPlaybackLinks(content, mediaLinks),
      canEdit:
        session.user.role === "OWNER" ||
        (permissions.canContribute && canChangeClassFlowContent(session.user, content)),
    }))

    return NextResponse.json({
      categories: categoriesWithPermissions,
      featured,
      progress,
      permissions,
    })
  } catch (error) {
    console.error("Failed to fetch class flows:", error)
    return NextResponse.json({ error: "Failed to fetch class flows" }, { status: 500 })
  }
}
