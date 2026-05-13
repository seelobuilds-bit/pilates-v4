import { NextRequest, NextResponse } from "next/server"
import { TeacherReviewStatus } from "@prisma/client"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { formatTeacherReview } from "@/lib/teacher-reviews"

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ teacherId: string }> }
) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) {
    return auth.error
  }

  try {
    const { teacherId } = await params

    const reviews = await db.teacherReview.findMany({
      where: {
        studioId: auth.studioId,
        teacherId,
      },
      include: {
        client: {
          select: { firstName: true, lastName: true },
        },
        classSession: {
          include: {
            classType: { select: { name: true } },
          },
        },
      },
      orderBy: [{ submittedAt: "desc" }, { requestedAt: "desc" }],
      take: 50,
    })

    return NextResponse.json({
      reviews: reviews.map((review) => ({
        id: review.id,
        status: review.status,
        requestedAt: review.requestedAt,
        submittedAt: review.submittedAt,
        publishedAt: review.publishedAt,
        className: review.classSession.classType.name,
        ...formatTeacherReview({
          client: review.client,
          rating: review.rating,
          comment: review.comment,
          publishedAt: review.publishedAt,
          submittedAt: review.submittedAt,
          requestedAt: review.requestedAt,
        }),
      })),
    })
  } catch (error) {
    console.error("Failed to fetch teacher reviews:", error)
    return NextResponse.json({ error: "Failed to fetch teacher reviews" }, { status: 500 })
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ teacherId: string }> }
) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) {
    return auth.error
  }

  try {
    const { teacherId } = await params
    const body = await request.json().catch(() => null)
    const reviewId = typeof body?.reviewId === "string" ? body.reviewId : ""
    const action = typeof body?.action === "string" ? body.action : ""

    if (!reviewId || !["approve", "reject"].includes(action)) {
      return NextResponse.json({ error: "Review action is required" }, { status: 400 })
    }

    const existing = await db.teacherReview.findFirst({
      where: {
        id: reviewId,
        teacherId,
        studioId: auth.studioId,
      },
      select: {
        id: true,
        status: true,
        rating: true,
      },
    })

    if (!existing) {
      return NextResponse.json({ error: "Review not found" }, { status: 404 })
    }

    if (existing.status !== TeacherReviewStatus.SUBMITTED || !existing.rating) {
      return NextResponse.json({ error: "Only submitted reviews can be moderated" }, { status: 400 })
    }

    const now = new Date()
    const updated = await db.teacherReview.update({
      where: { id: existing.id },
      data:
        action === "approve"
          ? {
              status: TeacherReviewStatus.APPROVED,
              approvedAt: now,
              publishedAt: now,
              rejectedAt: null,
              approvedByUserId: auth.userId,
            }
          : {
              status: TeacherReviewStatus.REJECTED,
              rejectedAt: now,
              approvedAt: null,
              publishedAt: null,
              approvedByUserId: auth.userId,
            },
      select: {
        id: true,
        status: true,
        approvedAt: true,
        rejectedAt: true,
        publishedAt: true,
      },
    })

    return NextResponse.json({ review: updated })
  } catch (error) {
    console.error("Failed to moderate teacher review:", error)
    return NextResponse.json({ error: "Failed to update review" }, { status: 500 })
  }
}
