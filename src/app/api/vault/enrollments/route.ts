import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { summarizeVaultEnrollments } from "@/lib/vault/analytics"
import {
  currentVaultSubscriptionAccessWhere,
  sessionCanOwnVaultAudience,
} from "@/lib/vault-access"

// GET - Fetch enrollments
export async function GET(request: NextRequest) {
  const session = await getSession()
  const { searchParams } = new URL(request.url)
  
  const courseId = searchParams.get("courseId")
  const myEnrollments = searchParams.get("myEnrollments")

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  if (myEnrollments !== "true") {
    if (!session.user.studioId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    if (session.user.role !== "OWNER" && session.user.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }
  }

  try {
    if (courseId) {
      const course = await db.vaultCourse.findUnique({
        where: { id: courseId },
        select: { studioId: true },
      })

      if (!course) {
        return NextResponse.json({ error: "Course not found" }, { status: 404 })
      }

      const disabledResponse = await requireStudioFeatureGate(course.studioId, "vaultEnabled", "Vault")
      if (disabledResponse) return disabledResponse
    } else if (session.user.studioId) {
      const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "vaultEnabled", "Vault")
      if (disabledResponse) return disabledResponse
    }

    // Build where clause
    const where: Record<string, unknown> = {}

    if (courseId) {
      where.courseId = courseId
    }

    // If fetching user's own enrollments
    if (myEnrollments === "true" && session?.user) {
      const orConditions = []
      if (session.user.teacherId) {
        orConditions.push({ teacherId: session.user.teacherId })
      }
      orConditions.push({ userId: session.user.id })
      where.OR = orConditions
    }

    // For studio admin, filter by studio's courses
    if (session?.user?.studioId && !myEnrollments) {
      where.course = { studioId: session.user.studioId }
    }

    const enrollments = await db.vaultEnrollment.findMany({
      where,
      include: {
        course: {
          select: {
            id: true,
            title: true,
            slug: true,
            thumbnailUrl: true,
            pricingType: true,
            price: true
          }
        },
        client: {
          select: { id: true, firstName: true, lastName: true, email: true }
        },
        teacher: {
          include: {
            user: { select: { firstName: true, lastName: true, email: true } }
          }
        },
        user: {
          select: { id: true, firstName: true, lastName: true, email: true }
        },
        affiliateLink: {
          select: {
            code: true,
            teacher: {
              include: {
                user: { select: { firstName: true, lastName: true } }
              }
            }
          }
        },
        progress: {
          select: { lessonId: true, isCompleted: true }
        }
      },
      orderBy: { enrolledAt: "desc" }
    })

    // Get stats
    const stats = summarizeVaultEnrollments(enrollments)

    return NextResponse.json({ enrollments, stats })
  } catch (error) {
    console.error("Failed to fetch enrollments:", error)
    return NextResponse.json({ error: "Failed to fetch enrollments" }, { status: 500 })
  }
}

// POST - Create enrollment (enroll in course)
export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { courseId, affiliateCode } = body

    if (session.user.isDemoSession) {
      return NextResponse.json({ error: "Demo sessions cannot create enrollments" }, { status: 403 })
    }

    // Get the course
    const course = await db.vaultCourse.findUnique({
      where: { id: courseId }
    })

    if (!course) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 })
    }

    if (!session.user.studioId || session.user.studioId !== course.studioId) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 })
    }

    if (!sessionCanOwnVaultAudience(session.user, course.audience)) {
      return NextResponse.json({ error: "This course is not available for your account type" }, { status: 403 })
    }

    const disabledResponse = await requireStudioFeatureGate(course.studioId, "vaultEnabled", "Vault")
    if (disabledResponse) return disabledResponse

    if (!course.isPublished) {
      return NextResponse.json({ error: "Course is not available" }, { status: 400 })
    }

    // Paid course checkout has never had a provider-verified server flow. Do
    // not accept omitted or browser-authored payment claims as proof of sale.
    if (course.pricingType !== "FREE") {
      return NextResponse.json(
        { error: "Paid course checkout is not available yet. No enrollment was created." },
        { status: 409 }
      )
    }

    // Check if already enrolled
    const enrollmentCheckConditions = []
    if (session.user.teacherId) {
      enrollmentCheckConditions.push({ teacherId: session.user.teacherId })
    }
    enrollmentCheckConditions.push({ userId: session.user.id })
    
    const existingEnrollment = await db.vaultEnrollment.findFirst({
      where: {
        courseId,
        OR: enrollmentCheckConditions
      }
    })

    if (existingEnrollment) {
      return NextResponse.json({ error: "Already enrolled in this course" }, { status: 400 })
    }

    // Check affiliate link
    let affiliateLink = null
    if (affiliateCode) {
      affiliateLink = await db.vaultAffiliateLink.findFirst({
        where: { code: affiliateCode, courseId, isActive: true }
      })
    }

    // Calculate expiry date for time-limited access
    let expiresAt = null
    if (course.accessType === "TIME_LIMITED" && course.accessDays) {
      expiresAt = new Date()
      expiresAt.setDate(expiresAt.getDate() + course.accessDays)
    }

    // Determine which ID to use
    const enrollmentData: Record<string, unknown> = {
      courseId,
      status: "ACTIVE",
      expiresAt,
      affiliateLinkId: affiliateLink?.id,
      paidAmount: 0,
    }

    // In dashboard context, use teacherId or userId (clientId is for booking frontend)
    if (session.user.teacherId) {
      enrollmentData.teacherId = session.user.teacherId
    } else {
      enrollmentData.userId = session.user.id
    }

    // Create enrollment
    const enrollment = await db.vaultEnrollment.create({
      data: enrollmentData as never,
      include: {
        course: { select: { id: true, title: true, slug: true } }
      }
    })

    // Note: Community chat is now subscription-tier only, not per-course enrollment

    // Update course enrollment count
    await db.vaultCourse.update({
      where: { id: courseId },
      data: { enrollmentCount: { increment: 1 } }
    })

    return NextResponse.json(enrollment)
  } catch (error) {
    console.error("Failed to create enrollment:", error)
    return NextResponse.json({ error: "Failed to enroll" }, { status: 500 })
  }
}

// PATCH - Update enrollment (progress, status)
export async function PATCH(request: NextRequest) {
  const session = await getSession()

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { enrollmentId, lessonId, action } = body

    const ownershipConditions: Array<Record<string, string>> = [
      { userId: session.user.id },
    ]
    if (session.user.teacherId) {
      ownershipConditions.push({ teacherId: session.user.teacherId })
    }

    const enrollment = await db.vaultEnrollment.findFirst({
      where: {
        id: enrollmentId,
        OR: ownershipConditions,
      },
      include: {
        course: {
          include: {
            modules: {
              include: {
                lessons: true
              }
            }
          }
        }
      }
    })

    if (!enrollment) {
      return NextResponse.json({ error: "Enrollment not found" }, { status: 404 })
    }

    if (!session.user.studioId || session.user.studioId !== enrollment.course.studioId) {
      return NextResponse.json({ error: "Enrollment not found" }, { status: 404 })
    }

    if (
      (enrollment.status !== "ACTIVE" && enrollment.status !== "COMPLETED") ||
      (enrollment.expiresAt && enrollment.expiresAt <= new Date())
    ) {
      return NextResponse.json({ error: "Enrollment access has expired" }, { status: 403 })
    }

    if (enrollment.course.pricingType !== "FREE") {
      const subscriptionIdentity = session.user.teacherId
        ? { teacherId: session.user.teacherId }
        : { userId: session.user.id }
      const currentSubscription = enrollment.subscriptionId
        ? await db.vaultSubscriber.findFirst({
            where: {
              id: enrollment.subscriptionId,
              ...subscriptionIdentity,
              plan: {
                studioId: enrollment.course.studioId,
                ...(enrollment.course.audience === "ALL"
                  ? {}
                  : { audience: enrollment.course.audience }),
              },
              ...currentVaultSubscriptionAccessWhere(),
            },
            select: { id: true },
          })
        : null
      if (!enrollment.course.includeInSubscription || !currentSubscription) {
        return NextResponse.json(
          { error: "Paid course access has not been verified" },
          { status: 403 }
        )
      }
    }

    const disabledResponse = await requireStudioFeatureGate(enrollment.course.studioId, "vaultEnabled", "Vault")
    if (disabledResponse) return disabledResponse

    const courseLessonIds = new Set(
      enrollment.course.modules.flatMap((module) => module.lessons.map((lesson) => lesson.id))
    )
    if (lessonId && !courseLessonIds.has(lessonId)) {
      return NextResponse.json({ error: "Lesson not found in this enrollment" }, { status: 404 })
    }

    // Mark lesson as complete
    if (action === "completeLesson" && lessonId) {
      await db.vaultProgress.upsert({
        where: {
          enrollmentId_lessonId: { enrollmentId, lessonId }
        },
        update: {
          isCompleted: true,
          completedAt: new Date()
        },
        create: {
          enrollmentId,
          lessonId,
          isCompleted: true,
          completedAt: new Date()
        }
      })

      // Calculate progress percentage
      const totalLessons = enrollment.course.modules.reduce(
        (sum, mod) => sum + mod.lessons.length, 0
      )
      const completedLessons = await db.vaultProgress.count({
        where: { enrollmentId, isCompleted: true }
      })

      const progressPercent = totalLessons > 0 
        ? Math.round((completedLessons / totalLessons) * 100)
        : 0

      // Update enrollment progress
      const isCompleted = progressPercent === 100

      await db.vaultEnrollment.update({
        where: { id: enrollmentId },
        data: {
          progressPercent,
          lessonsCompleted: completedLessons,
          lastAccessedAt: new Date(),
          ...(isCompleted && {
            status: "COMPLETED",
            completedAt: new Date()
          })
        }
      })

      return NextResponse.json({ 
        success: true, 
        progressPercent,
        lessonsCompleted: completedLessons,
        isCompleted
      })
    }

    // Update video progress
    if (action === "updateVideoProgress" && lessonId) {
      const { watchedSeconds, lastPosition } = body

      await db.vaultProgress.upsert({
        where: {
          enrollmentId_lessonId: { enrollmentId, lessonId }
        },
        update: {
          watchedSeconds,
          lastPosition
        },
        create: {
          enrollmentId,
          lessonId,
          watchedSeconds,
          lastPosition
        }
      })

      await db.vaultEnrollment.update({
        where: { id: enrollmentId },
        data: { lastAccessedAt: new Date() }
      })

      return NextResponse.json({ success: true })
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 })
  } catch (error) {
    console.error("Failed to update enrollment:", error)
    return NextResponse.json({ error: "Failed to update enrollment" }, { status: 500 })
  }
}










