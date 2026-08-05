import { Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  const { subdomain } = await params

  try {
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    const body = await request.json()
    const courseId = typeof body?.courseId === "string" ? body.courseId : ""
    const affiliateCode =
      typeof body?.affiliateCode === "string" ? body.affiliateCode.trim() : ""
    if (!courseId) {
      return NextResponse.json({ error: "courseId is required" }, { status: 400 })
    }

    const [client, course] = await Promise.all([
      db.client.findFirst({
        where: { id: decoded.clientId, studioId: studio.id },
        select: { id: true },
      }),
      db.vaultCourse.findFirst({
        where: {
          id: courseId,
          studioId: studio.id,
          isPublished: true,
          pricingType: "FREE",
          audience: { in: ["CLIENTS", "ALL"] },
        },
        select: {
          id: true,
          accessType: true,
          accessDays: true,
        },
      }),
    ])
    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }
    if (!course) {
      return NextResponse.json(
        { error: "Only published free courses for clients can be enrolled here" },
        { status: 409 }
      )
    }

    const disabledResponse = await requireStudioFeatureGate(studio.id, "vaultEnabled", "Vault")
    if (disabledResponse) return disabledResponse

    const affiliateLink = affiliateCode
      ? await db.vaultAffiliateLink.findFirst({
          where: { code: affiliateCode, courseId: course.id, isActive: true },
          select: { id: true },
        })
      : null

    const now = new Date()
    const expiresAt =
      course.accessType === "TIME_LIMITED" && course.accessDays
        ? new Date(now.getTime() + course.accessDays * 24 * 60 * 60 * 1000)
        : null

    const enrollment = await db.$transaction(async (tx) => {
      const lockKey = `vault-free-enrollment:${course.id}:${client.id}`
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`
      )

      const existing = await tx.vaultEnrollment.findFirst({
        where: { courseId: course.id, clientId: client.id },
        include: { progress: true },
      })
      if (existing) {
        const hasCurrentAccess =
          (existing.status === "ACTIVE" || existing.status === "COMPLETED") &&
          (!existing.expiresAt || existing.expiresAt > now)
        if (hasCurrentAccess) return existing

        return tx.vaultEnrollment.update({
          where: { id: existing.id },
          data: {
            status: "ACTIVE",
            expiresAt,
            completedAt: null,
            affiliateLinkId: affiliateLink?.id || existing.affiliateLinkId,
            paidAmount: 0,
            paidAt: null,
            paymentMethod: null,
            transactionId: null,
          },
          include: { progress: true },
        })
      }

      const created = await tx.vaultEnrollment.create({
        data: {
          courseId: course.id,
          clientId: client.id,
          status: "ACTIVE",
          expiresAt,
          affiliateLinkId: affiliateLink?.id,
          paidAmount: 0,
        },
        include: { progress: true },
      })
      await tx.vaultCourse.update({
        where: { id: course.id },
        data: { enrollmentCount: { increment: 1 } },
      })
      return created
    })

    return NextResponse.json({ enrollment })
  } catch (error) {
    console.error("Failed to create client Vault enrollment:", error)
    return NextResponse.json({ error: "Failed to enroll" }, { status: 500 })
  }
}

