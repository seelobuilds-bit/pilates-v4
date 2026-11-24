import { NextRequest, NextResponse } from "next/server"
import { buildMobileClassFlowDetailResponse } from "@/lib/class-flows/response"
import { signClassFlowMediaLinks, withClassFlowAppLinks } from "@/lib/class-flows/media-links"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ contentId: string }> }
) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded

    if (decoded.role === "CLIENT") {
      return NextResponse.json({ error: "Class flows are only available for studio and teacher accounts" }, { status: 403 })
    }

    if (decoded.role === "TEACHER" && !decoded.teacherId) {
      return NextResponse.json({ error: "Teacher session invalid" }, { status: 401 })
    }

    const studio = auth.studio
    const moduleAccess = await getStudioModuleAccess(studio.id)
    if (!moduleAccess.classFlowsEnabled) {
      return NextResponse.json({ error: "Class flows are not available" }, { status: 403 })
    }

    const { contentId } = await params
    const content = await db.classFlowContent.findFirst({
      where: {
        id: contentId,
        isPublished: true,
        category: {
          isActive: true,
          studioId: studio.id,
        },
      },
      select: {
        id: true,
        title: true,
        description: true,
        type: true,
        difficulty: true,
        duration: true,
        videoUrl: true,
        pdfUrl: true,
        thumbnailUrl: true,
        articleContent: true,
        isFeatured: true,
        tags: true,
        createdAt: true,
        updatedAt: true,
        categoryId: true,
        category: {
          select: {
            id: true,
            name: true,
            description: true,
            icon: true,
            color: true,
          },
        },
      },
    })

    if (!content) {
      return NextResponse.json({ error: "Content not found" }, { status: 404 })
    }

    const [categoryContentCount, relatedRows, recentRequests] = await Promise.all([
      db.classFlowContent.count({
        where: {
          categoryId: content.categoryId,
          isPublished: true,
          category: {
            studioId: studio.id,
            isActive: true,
          },
        },
      }),
      db.classFlowContent.findMany({
        where: {
          categoryId: content.categoryId,
          isPublished: true,
          id: { not: content.id },
          category: {
            studioId: studio.id,
            isActive: true,
          },
        },
        select: {
          id: true,
          title: true,
          description: true,
          type: true,
          difficulty: true,
          duration: true,
          thumbnailUrl: true,
          isFeatured: true,
          tags: true,
        },
        orderBy: [{ isFeatured: "desc" }, { order: "asc" }, { updatedAt: "desc" }],
        take: 8,
      }),
      db.trainingRequest.findMany({
        where: {
          studioId: studio.id,
          ...(decoded.role === "TEACHER" ? { requestedById: decoded.teacherId! } : {}),
        },
        select: {
          id: true,
          title: true,
          status: true,
          createdAt: true,
          preferredDate1: true,
          scheduledDate: true,
        },
        orderBy: {
          createdAt: "desc",
        },
        take: 8,
      }),
    ])

    const progressRows =
      decoded.role === "TEACHER" && decoded.teacherId
        ? await db.classFlowProgress.findMany({
            where: {
              studioId: studio.id,
              teacherId: decoded.teacherId,
              contentId: {
                in: [content.id, ...relatedRows.map((item) => item.id)],
              },
            },
            select: {
              contentId: true,
              isCompleted: true,
              progressPercent: true,
              lastViewedAt: true,
              completedAt: true,
              notes: true,
            },
          })
        : []

    // The apps open the video or PDF outside the app, so they get full signed links.
    const mediaLinks = await signClassFlowMediaLinks(studio.id, [content])

    return NextResponse.json(
      buildMobileClassFlowDetailResponse({
        role: decoded.role,
        studio: toMobileStudioSummary(studio),
        content: withClassFlowAppLinks(content, mediaLinks, request.nextUrl.origin),
        categoryContentCount,
        relatedRows,
        progressRows,
        recentRequests,
        canUpdateProgress: decoded.role === "TEACHER",
      })
    )
  } catch (error) {
    console.error("Mobile class flow detail error:", error)
    return NextResponse.json({ error: "Failed to load class flow detail" }, { status: 500 })
  }
}
