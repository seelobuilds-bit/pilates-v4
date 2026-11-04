import { NextRequest, NextResponse } from "next/server"
import { summarizeClassFlowAdminOverview } from "@/lib/class-flows/analytics"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { signClassFlowMediaLinks, withClassFlowPlaybackLinks } from "@/lib/class-flows/media-links"
import {
  isClassFlowsFeatureEnabled,
  isTeacherClassFlowContributionEnabled,
} from "@/lib/class-flows/access"
import { publicTeacherSelect } from "@/lib/teacher-public-select"

// GET - Fetch all categories and content for admin management
export async function GET() {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    if (!(await isClassFlowsFeatureEnabled(session.user.studioId))) {
      return NextResponse.json({ error: "Class flows are not available" }, { status: 404 })
    }

    const categories = await db.classFlowCategory.findMany({
      where: {
        studioId: session.user.studioId,
      },
      include: {
        contents: {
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

    // Get teacher progress stats for this studio
    const [progressStats, completedCount, trainingRequests, studioTeachers] = await Promise.all([
      db.classFlowProgress.groupBy({
        by: ["contentId"],
        where: { studioId: session.user.studioId },
        _count: { id: true },
        _sum: { progressPercent: true }
      }),
      db.classFlowProgress.count({
        where: {
          studioId: session.user.studioId,
          isCompleted: true
        }
      }),
      db.trainingRequest.findMany({
        where: { studioId: session.user.studioId },
        include: {
          requestedBy: {
            include: {
              user: {
                select: { firstName: true, lastName: true }
              }
            }
          }
        },
        orderBy: { createdAt: "desc" },
        take: 10
      }),
      db.teacher.findMany({
        where: {
          studioId: session.user.studioId,
          isActive: true
        },
        select: {
          id: true,
          user: {
            select: {
              firstName: true,
              lastName: true
            }
          }
        },
        orderBy: {
          user: {
            firstName: "asc"
          }
        }
      })
    ])

    const stats = summarizeClassFlowAdminOverview(
      progressStats.map((progress) => ({ viewCount: progress._count.id })),
      completedCount,
      trainingRequests
    )

    const mediaLinks = await signClassFlowMediaLinks(
      session.user.studioId,
      categories.flatMap((category) => category.contents)
    )

    return NextResponse.json({
      categories: categories.map((category) => ({
        ...category,
        contents: category.contents.map((content) => withClassFlowPlaybackLinks(content, mediaLinks)),
      })),
      stats,
      trainingRequests,
      teachers: studioTeachers.map((teacher) => ({
        id: teacher.id,
        name: `${teacher.user.firstName} ${teacher.user.lastName}`
      }))
    })
  } catch (error) {
    console.error("Failed to fetch admin data:", error)
    return NextResponse.json({ error: "Failed to fetch data" }, { status: 500 })
  }
}

// POST - Create new category
export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    if (!(await isClassFlowsFeatureEnabled(session.user.studioId))) {
      return NextResponse.json({ error: "Class flows are not available" }, { status: 404 })
    }

    if (session.user.role !== "OWNER") {
      const teacherAllowed =
        session.user.role === "TEACHER" &&
        Boolean(session.user.teacherId) &&
        (await isTeacherClassFlowContributionEnabled(session.user.studioId))

      if (!teacherAllowed) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
      }
    }

    const body = await request.json()
    const { name, description, icon, color } = body
    const normalizedName = typeof name === "string" ? name.trim() : ""

    if (!normalizedName) {
      return NextResponse.json({ error: "Category name is required" }, { status: 400 })
    }

    const existingCount = await db.classFlowCategory.count({
      where: { studioId: session.user.studioId },
    })

    const category = await db.classFlowCategory.create({
      data: {
        name: normalizedName,
        description,
        icon,
        color,
        order: existingCount,
        studioId: session.user.studioId,
      }
    })

    return NextResponse.json(category)
  } catch (error) {
    console.error("Failed to create category:", error)
    return NextResponse.json({ error: "Failed to create category" }, { status: 500 })
  }
}

















