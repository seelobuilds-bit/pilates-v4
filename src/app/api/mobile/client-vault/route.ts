import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { currentVaultSubscriptionAccessWhere } from "@/lib/vault-access"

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
    if (decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Client vault is available for client accounts only" }, { status: 403 })
    }

    const studio = auth.studio
    const disabledResponse = await requireStudioFeatureGate(studio.id, "vaultEnabled", "Vault")
    if (disabledResponse) return disabledResponse

    const clientId = decoded.clientId || decoded.sub

    const client = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: studio.id,
      },
      select: {
        id: true,
        studioId: true,
      },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const now = new Date()
    const subscriptions = await db.vaultSubscriber.findMany({
      where: {
        clientId: client.id,
        ...currentVaultSubscriptionAccessWhere(now),
      },
      include: {
        plan: {
          select: {
            audience: true,
          },
        },
      },
    })

    const audiences = subscriptions.map((subscription) => subscription.plan.audience)

    const enrollments = await db.vaultEnrollment.findMany({
      where: {
        clientId: client.id,
        course: { studioId: client.studioId, pricingType: "FREE" },
        status: { in: ["ACTIVE", "COMPLETED"] },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            subtitle: true,
            slug: true,
            category: true,
            thumbnailUrl: true,
            updatedAt: true,
            _count: { select: { modules: true } },
          },
        },
      },
    })

    const subscriptionCourses =
      audiences.length > 0
        ? await db.vaultCourse.findMany({
            where: {
              studioId: client.studioId,
              isPublished: true,
              includeInSubscription: true,
              audience: { in: audiences },
            },
            select: {
              id: true,
              title: true,
              subtitle: true,
              slug: true,
              category: true,
              thumbnailUrl: true,
              updatedAt: true,
              _count: { select: { modules: true } },
            },
          })
        : []

    const courseMap = new Map<
      string,
      {
        id: string
        title: string
        subtitle: string | null
        slug: string
        category: string | null
        thumbnailUrl: string | null
        updatedAt: Date
        moduleCount: number
        progressPercent: number
      }
    >()

    for (const enrollment of enrollments) {
      courseMap.set(enrollment.course.id, {
        id: enrollment.course.id,
        title: enrollment.course.title,
        subtitle: enrollment.course.subtitle,
        slug: enrollment.course.slug,
        category: enrollment.course.category,
        thumbnailUrl: enrollment.course.thumbnailUrl,
        updatedAt: enrollment.course.updatedAt,
        moduleCount: enrollment.course._count.modules,
        progressPercent: enrollment.progressPercent ?? 0,
      })
    }

    for (const course of subscriptionCourses) {
      if (!courseMap.has(course.id)) {
        courseMap.set(course.id, {
          id: course.id,
          title: course.title,
          subtitle: course.subtitle,
          slug: course.slug,
          category: course.category,
          thumbnailUrl: course.thumbnailUrl,
          updatedAt: course.updatedAt,
          moduleCount: course._count.modules,
          progressPercent: 0,
        })
      }
    }

    const courses = Array.from(courseMap.values()).sort((left, right) => {
      if (left.progressPercent !== right.progressPercent) {
        return right.progressPercent - left.progressPercent
      }
      return left.title.localeCompare(right.title)
    })

    return NextResponse.json({
      role: "CLIENT",
      studio: toMobileStudioSummary(studio),
      stats: {
        totalCourses: courses.length,
        inProgressCourses: courses.filter((course) => course.progressPercent > 0 && course.progressPercent < 100).length,
        completedCourses: courses.filter((course) => course.progressPercent >= 100).length,
      },
      courses: courses.map((course) => ({
        ...course,
        updatedAt: course.updatedAt.toISOString(),
      })),
    })
  } catch (error) {
    console.error("Mobile client vault error:", error)
    return NextResponse.json({ error: "Failed to load client vault" }, { status: 500 })
  }
}
