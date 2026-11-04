import { ContentType, DifficultyLevel, Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildMobileClassFlowsCatalogResponse } from "@/lib/class-flows/response"
import { signClassFlowMediaLinks, withClassFlowAppLinks } from "@/lib/class-flows/media-links"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

const CONTENT_TYPES = new Set<ContentType>(["VIDEO", "PDF", "ARTICLE", "QUIZ"])
const DIFFICULTY_LEVELS = new Set<DifficultyLevel>(["BEGINNER", "INTERMEDIATE", "ADVANCED", "EXPERT"])

function parseContentType(value: string | null): ContentType | null {
  if (!value) return null
  const normalized = value.toUpperCase() as ContentType
  return CONTENT_TYPES.has(normalized) ? normalized : null
}

function parseDifficulty(value: string | null): DifficultyLevel | null {
  if (!value) return null
  const normalized = value.toUpperCase() as DifficultyLevel
  return DIFFICULTY_LEVELS.has(normalized) ? normalized : null
}

export async function GET(request: NextRequest) {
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

    const studioSummary = toMobileStudioSummary(studio)

    const categoryId = String(request.nextUrl.searchParams.get("categoryId") || "").trim() || null
    const type = parseContentType(request.nextUrl.searchParams.get("type"))
    const difficulty = parseDifficulty(request.nextUrl.searchParams.get("difficulty"))
    const featuredOnly = request.nextUrl.searchParams.get("featuredOnly") === "1"
    const search = String(request.nextUrl.searchParams.get("search") || "").trim()

    const contentWhere: Prisma.ClassFlowContentWhereInput = {
      isPublished: true,
      ...(type ? { type } : {}),
      ...(difficulty ? { difficulty } : {}),
      ...(featuredOnly ? { isFeatured: true } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              { description: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    }

    const categories = await db.classFlowCategory.findMany({
      where: {
        isActive: true,
        studioId: studio.id,
        ...(categoryId ? { id: categoryId } : {}),
      },
      select: {
        id: true,
        name: true,
        description: true,
        icon: true,
        color: true,
        contents: {
          where: contentWhere,
          orderBy: [{ order: "asc" }, { createdAt: "desc" }],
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
            isFeatured: true,
            tags: true,
          },
        },
      },
      orderBy: { order: "asc" },
    })

    const featured = await db.classFlowContent.findMany({
      where: {
        ...contentWhere,
        isFeatured: true,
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
        videoUrl: true,
        pdfUrl: true,
        thumbnailUrl: true,
        isFeatured: true,
        tags: true,
      },
      orderBy: [{ updatedAt: "desc" }],
      take: 8,
    })

    const contentIds = Array.from(
      new Set(categories.flatMap((category) => category.contents.map((content) => content.id)))
    )

    const progressRows =
      decoded.role === "TEACHER" && decoded.teacherId && contentIds.length
        ? await db.classFlowProgress.findMany({
            where: {
              studioId: studio.id,
              teacherId: decoded.teacherId,
              contentId: { in: contentIds },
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

    const recentRequests = await db.trainingRequest.findMany({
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
      orderBy: { createdAt: "desc" },
      take: 6,
    })

    // The apps open videos and PDFs outside the app, so they get full signed links.
    const mediaLinks = await signClassFlowMediaLinks(studio.id, [
      ...categories.flatMap((category) => category.contents),
      ...featured,
    ])
    const origin = request.nextUrl.origin

    return NextResponse.json(
      buildMobileClassFlowsCatalogResponse({
        role: decoded.role,
        studio: studioSummary,
        filters: {
          categoryId,
          type,
          difficulty,
          featuredOnly,
          search,
        },
        categories: categories.map((category) => ({
          ...category,
          contents: category.contents.map((content) => withClassFlowAppLinks(content, mediaLinks, origin)),
        })),
        featured: featured.map((content) => withClassFlowAppLinks(content, mediaLinks, origin)),
        progressRows,
        recentRequests,
      })
    )
  } catch (error) {
    console.error("Mobile class flows error:", error)
    return NextResponse.json({ error: "Failed to load class flows" }, { status: 500 })
  }
}
