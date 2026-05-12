import { NextRequest, NextResponse } from "next/server"
import { TeacherReviewStatus } from "@prisma/client"
import { db } from "@/lib/db"
import {
  buildTeacherReviewSubmitWhere,
  getTeacherReviewSubmissionBlock,
  resolveTeacherReviewStatus,
} from "@/lib/teacher-reviews"

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params

    const review = await db.teacherReview.findUnique({
      where: { reviewToken: token },
      include: {
        teacher: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
        classSession: {
          include: {
            classType: {
              select: { name: true },
            },
            location: {
              select: { name: true },
            },
          },
        },
        studio: {
          select: {
            name: true,
            subdomain: true,
            primaryColor: true,
            brandingConfig: {
              select: {
                primaryColor: true,
                canvasColor: true,
                surfaceColor: true,
                textPrimary: true,
                textMuted: true,
              },
            },
            appConfig: {
              select: {
                reviewAutoPublishMinRating: true,
              },
            },
          },
        },
      },
    })

    if (!review) {
      return NextResponse.json({ error: "Review request not found" }, { status: 404 })
    }

    return NextResponse.json({
      id: review.id,
      status: review.status,
      rating: review.rating,
      comment: review.comment,
      requestedAt: review.requestedAt,
      submittedAt: review.submittedAt,
      studio: {
        name: review.studio.name,
        subdomain: review.studio.subdomain,
        primaryColor:
          review.studio.brandingConfig?.primaryColor || review.studio.primaryColor || "#e3120b",
        canvasColor: review.studio.brandingConfig?.canvasColor || "#f9f9f9",
        surfaceColor: review.studio.brandingConfig?.surfaceColor || "#ffffff",
        textPrimary: review.studio.brandingConfig?.textPrimary || "#111827",
        textMuted: review.studio.brandingConfig?.textMuted || "#6b7280",
        reviewAutoPublishMinRating: review.studio.appConfig?.reviewAutoPublishMinRating ?? 5,
      },
      teacher: {
        name: `${review.teacher.user.firstName} ${review.teacher.user.lastName}`.trim(),
      },
      classSession: {
        className: review.classSession.classType.name,
        locationName: review.classSession.location.name,
        startTime: review.classSession.startTime,
      },
    })
  } catch (error) {
    console.error("Failed to fetch review request:", error)
    return NextResponse.json({ error: "Failed to fetch review request" }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const body = await request.json().catch(() => null)
    const rating = Math.round(Number(body?.rating))
    const comment = typeof body?.comment === "string" ? body.comment.trim() : ""

    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      return NextResponse.json({ error: "Rating must be between 1 and 5" }, { status: 400 })
    }

    const review = await db.teacherReview.findUnique({
      where: { reviewToken: token },
      include: {
        studio: {
          select: {
            appConfig: {
              select: {
                reviewAutoPublishMinRating: true,
              },
            },
          },
        },
      },
    })

    if (!review) {
      return NextResponse.json({ error: "Review request not found" }, { status: 404 })
    }

    const submissionBlock = getTeacherReviewSubmissionBlock(review.status)
    if (submissionBlock) {
      return NextResponse.json({ error: submissionBlock }, { status: 400 })
    }

    const nextStatus = resolveTeacherReviewStatus({
      rating,
      autoPublishThreshold: review.studio.appConfig?.reviewAutoPublishMinRating ?? 5,
    })

    const now = new Date()
    const submitted = await db.teacherReview.updateMany({
      where: buildTeacherReviewSubmitWhere(review.id),
      data: {
        rating,
        comment: comment || null,
        submittedAt: now,
        status: nextStatus,
        ...(nextStatus === TeacherReviewStatus.APPROVED
          ? {
              approvedAt: now,
              publishedAt: now,
            }
          : {
              approvedAt: null,
              publishedAt: null,
          }),
      },
    })

    if (submitted.count === 0) {
      return NextResponse.json(
        { error: "This review has already been submitted and is waiting for moderation" },
        { status: 400 }
      )
    }

    const updated = await db.teacherReview.findUniqueOrThrow({
      where: { id: review.id },
      select: {
        id: true,
        status: true,
        rating: true,
        comment: true,
        publishedAt: true,
      },
    })

    return NextResponse.json({
      success: true,
      review: updated,
      autoPublished: updated.status === TeacherReviewStatus.APPROVED,
    })
  } catch (error) {
    console.error("Failed to submit teacher review:", error)
    return NextResponse.json({ error: "Failed to submit teacher review" }, { status: 500 })
  }
}
