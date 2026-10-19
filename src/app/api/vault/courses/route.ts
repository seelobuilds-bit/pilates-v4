import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { publicTeacherSelect } from "@/lib/teacher-public-select"

// GET - Fetch courses (with filters)
export async function GET(request: NextRequest) {
  const session = await getSession()
  const { searchParams } = new URL(request.url)
  
  const audience = searchParams.get("audience")
  const category = searchParams.get("category")
  const published = searchParams.get("published")
  const featured = searchParams.get("featured")
  const search = searchParams.get("search")
  const myCreated = searchParams.get("myCreated")
  const myEnrolled = searchParams.get("myEnrolled")
  const subdomain = searchParams.get("subdomain")

  try {
    let scopedStudioId = session?.user?.studioId || null
    if (!scopedStudioId && subdomain) {
      const studio = await db.studio.findUnique({
        where: { subdomain },
        select: { id: true },
      })
      scopedStudioId = studio?.id || null
    }

    // Every list is one studio's courses.
    if (!scopedStudioId) {
      return NextResponse.json({ error: "Studio context required" }, { status: 400 })
    }

    const disabledResponse = await requireStudioFeatureGate(scopedStudioId, "vaultEnabled", "Vault")
    if (disabledResponse) return disabledResponse

    // Staff of this studio (and HQ) can see drafts; everyone else sees published courses only.
    const isStudioStaff = Boolean(session?.user?.studioId && session.user.studioId === scopedStudioId)
    const canSeeDrafts = isStudioStaff || session?.user?.role === "HQ_ADMIN"

    // Build where clause
    const where: Record<string, unknown> = { studioId: scopedStudioId }

    // "My enrolled" lists only the signed-in person's own enrolments
    if (myEnrolled) {
      if (!session?.user?.id) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
      }
      where.enrollments = {
        some: session.user.teacherId
          ? { OR: [{ teacherId: session.user.teacherId }, { userId: session.user.id }] }
          : { userId: session.user.id },
      }
    }

    if (
      !myEnrolled &&
      session?.user?.role === "TEACHER" &&
      session.user.teacherId
    ) {
      where.AND = [
        {
          OR: [
            { audience: { in: ["TEACHERS", "ALL"] } },
            { creatorId: session.user.teacherId },
            { instructors: { some: { teacherId: session.user.teacherId } } },
          ],
        },
      ]
    }

    // If teacher viewing their created courses
    if (myCreated === "true" && session?.user?.teacherId) {
      where.creatorId = session.user.teacherId
    }

    if (audience) {
      where.audience = audience
    }

    if (category) {
      where.category = category
    }

    if (!canSeeDrafts) {
      where.isPublished = true
    } else if (published === "true") {
      where.isPublished = true
    } else if (published === "false") {
      where.isPublished = false
    }

    if (featured === "true") {
      where.isFeatured = true
    }

    if (search) {
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } }
      ]
    }

    const courses = await db.vaultCourse.findMany({
      where,
      include: {
        studio: {
          select: { id: true, name: true }
        },
        creator: { select: publicTeacherSelect },
        instructors: {
          include: {
            teacher: { select: publicTeacherSelect }
          }
        },
        _count: {
          select: {
            modules: true,
            enrollments: true,
            reviews: true
          }
        }
      },
      orderBy: [
        { isFeatured: "desc" },
        { createdAt: "desc" }
      ]
    })

    // Get categories for filters
    const categories = await db.vaultCourse.findMany({
      where: { studioId: scopedStudioId, ...(canSeeDrafts ? {} : { isPublished: true }) },
      select: { category: true },
      distinct: ["category"]
    })

    return NextResponse.json({
      courses,
      categories: categories.map(c => c.category).filter(Boolean)
    })
  } catch (error) {
    console.error("Failed to fetch courses:", error)
    return NextResponse.json({ error: "Failed to fetch courses" }, { status: 500 })
  }
}

// POST - Create a new course
export async function POST(request: NextRequest) {
  const session = await getSession()

  // Must be studio owner or teacher
  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "vaultEnabled", "Vault")
  if (disabledResponse) return disabledResponse

  try {
    const body = await request.json()
    const {
      title,
      subtitle,
      description,
      thumbnailUrl,
      coverPlaceholderText,
      promoVideoUrl,
      audience,
      category,
      tags,
      difficulty,
      pricingType,
      price,
      currency,
      subscriptionInterval,
      subscriptionPrice,
      accessType,
      accessDays,
      dripIntervalDays,
      hasLiveEvents,
      hasCertificate,
      affiliateEnabled,
      affiliateCommission,
      includeInSubscription
    } = body

    // Generate slug from title
    const baseSlug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
    
    // Make slug unique
    let slug = baseSlug
    let counter = 1
    while (await db.vaultCourse.findUnique({ where: { slug } })) {
      slug = `${baseSlug}-${counter}`
      counter++
    }

    const course = await db.vaultCourse.create({
      data: {
        title,
        slug,
        subtitle,
        description,
        thumbnailUrl,
        coverPlaceholderText,
        promoVideoUrl,
        audience: audience || "CLIENTS",
        category,
        tags: tags || [],
        difficulty,
        pricingType: pricingType || "ONE_TIME",
        price: price || 0,
        currency: currency || "USD",
        subscriptionInterval,
        subscriptionPrice,
        accessType: accessType || "LIFETIME",
        accessDays,
        dripIntervalDays,
        hasLiveEvents: hasLiveEvents ?? false,
        hasCertificate: hasCertificate ?? false,
        affiliateEnabled: affiliateEnabled ?? true,
        affiliateCommission: affiliateCommission ?? 20,
        includeInSubscription: includeInSubscription ?? false,
        studioId: session.user.studioId,
        creatorId: session.user.teacherId || undefined
      },
      include: {
        studio: { select: { id: true, name: true } },
        creator: { select: publicTeacherSelect },
        instructors: {
          include: {
            teacher: { select: publicTeacherSelect }
          }
        },
        _count: {
          select: {
            modules: true,
            enrollments: true,
            reviews: true
          }
        }
      }
    })

    // Note: Community chat is now subscription-tier only, not per-course

    return NextResponse.json(course)
  } catch (error) {
    console.error("Failed to create course:", error)
    return NextResponse.json({ error: "Failed to create course" }, { status: 500 })
  }
}













