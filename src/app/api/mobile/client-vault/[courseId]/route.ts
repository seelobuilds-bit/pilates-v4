import { NextRequest, NextResponse } from "next/server"
import { Prisma, VaultAudience } from "@prisma/client"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { buildMobileClientVaultCourseDetailResponse } from "@/lib/vault/response"
import { currentVaultSubscriptionAccessWhere } from "@/lib/vault-access"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ courseId: string }> }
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
    if (decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Client vault detail is available for client accounts only" }, { status: 403 })
    }

    const studio = auth.studio
    const disabledResponse = await requireStudioFeatureGate(studio.id, "vaultEnabled", "Vault")
    if (disabledResponse) return disabledResponse

    const clientId = decoded.clientId || decoded.sub
    const { courseId } = await params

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
    const [enrollment, subscriptions] = await Promise.all([
      db.vaultEnrollment.findFirst({
        where: {
          clientId: client.id,
          courseId,
          course: { studioId: client.studioId, pricingType: "FREE" },
          status: { in: ["ACTIVE", "COMPLETED"] },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        orderBy: {
          enrolledAt: "desc",
        },
        select: {
          id: true,
          status: true,
          progressPercent: true,
          lessonsCompleted: true,
          lastAccessedAt: true,
          progress: {
            select: {
              lessonId: true,
              isCompleted: true,
              lastPosition: true,
              updatedAt: true,
            },
          },
        },
      }),
      db.vaultSubscriber.findMany({
        where: {
          clientId: client.id,
          ...currentVaultSubscriptionAccessWhere(now),
        },
        select: {
          plan: {
            select: {
              audience: true,
            },
          },
        },
      }),
    ])

    const audiences = subscriptions.map((subscription) => subscription.plan.audience)
    const audienceFilters: VaultAudience[] = [VaultAudience.ALL, ...audiences]

    const accessWhere: Prisma.VaultCourseWhereInput[] = []
    if (enrollment) {
      accessWhere.push({ id: courseId })
    }
    // Subscription courses only for members with a current Vault subscription: "ALL" is in the
    // filter so an everyone-course matches any plan, not so that members without one get it.
    if (audiences.length > 0) {
      accessWhere.push({
        isPublished: true,
        includeInSubscription: true,
        audience: { in: audienceFilters },
      })
    }

    const course = await db.vaultCourse.findFirst({
      where: {
        id: courseId,
        studioId: client.studioId,
        OR: accessWhere,
      },
      select: {
        id: true,
        title: true,
        slug: true,
        subtitle: true,
        description: true,
        thumbnailUrl: true,
        promoVideoUrl: true,
        audience: true,
        category: true,
        difficulty: true,
        updatedAt: true,
        modules: {
          where: {
            isPublished: true,
            OR: [
              { subscriptionAudience: VaultAudience.ALL },
              { subscriptionAudience: { in: audienceFilters } },
            ],
          },
          orderBy: {
            order: "asc",
          },
          select: {
            id: true,
            title: true,
            description: true,
            order: true,
            lessons: {
              where: {
                isPublished: true,
              },
              orderBy: {
                order: "asc",
              },
              select: {
                id: true,
                title: true,
                description: true,
                order: true,
                contentType: true,
                isPreview: true,
                videoDuration: true,
                textContent: true,
                pdfUrl: true,
                videoUrl: true,
                resources: {
                  orderBy: {
                    createdAt: "asc",
                  },
                  select: {
                    id: true,
                    title: true,
                    type: true,
                    url: true,
                  },
                },
              },
            },
          },
        },
      },
    })

    if (!course) {
      return NextResponse.json({ error: "Vault course not found" }, { status: 404 })
    }

    return NextResponse.json(
      buildMobileClientVaultCourseDetailResponse({
        role: "CLIENT",
        studio: toMobileStudioSummary(studio),
        course,
        enrollment,
      })
    )
  } catch (error) {
    console.error("Mobile client vault detail error:", error)
    return NextResponse.json({ error: "Failed to load client vault detail" }, { status: 500 })
  }
}
