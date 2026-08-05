import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { currentVaultSubscriptionAccessWhere } from "@/lib/vault-access"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { parseVaultCoursePaymentReference } from "@/lib/vault-subscription-safety"

// GET - Fetch a single course with full details
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ courseId: string }> }
) {
  const { courseId } = await params
  const session = await getSession()
  const requestedSubdomain = request.nextUrl.searchParams.get("subdomain")

  try {
    const course = await db.vaultCourse.findUnique({
      where: { id: courseId },
      include: {
        studio: {
          select: { id: true, name: true, subdomain: true }
        },
        creator: {
          include: {
            user: { select: { firstName: true, lastName: true, email: true } }
          }
        },
        instructors: {
          include: {
            teacher: {
              include: {
                user: { select: { firstName: true, lastName: true } }
              }
            }
          }
        },
        modules: {
          orderBy: { order: "asc" },
          include: {
            lessons: {
              orderBy: { order: "asc" },
              include: {
                resources: true,
                _count: { select: { progress: true } }
              }
            }
          }
        },
        reviews: {
          where: { isApproved: true },
          orderBy: { createdAt: "desc" },
          take: 10,
          include: {
            client: { select: { firstName: true, lastName: true } },
            teacher: {
              include: {
                user: { select: { firstName: true, lastName: true } }
              }
            },
            user: { select: { firstName: true, lastName: true } }
          }
        },
        _count: {
          select: {
            enrollments: true,
            modules: true,
            reviews: true
          }
        }
      }
    })

    if (!course) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 })
    }

    const isSameStudio = Boolean(
      session?.user?.studioId && session.user.studioId === course.studioId
    )
    const hasStudioOwnerScope = Boolean(
      isSameStudio && session?.user?.role === "OWNER"
    )
    const hasTeacherCourseScope = Boolean(
      isSameStudio &&
      session?.user?.role === "TEACHER" &&
      session.user.teacherId &&
      (course.audience === "TEACHERS" ||
        course.audience === "ALL" ||
        course.creatorId === session.user.teacherId ||
        course.instructors.some(
          (instructor) => instructor.teacherId === session.user.teacherId
        ))
    )
    const hasStudioStaffScope = hasStudioOwnerScope || hasTeacherCourseScope
    const hasPublicStudioScope = Boolean(
      requestedSubdomain && course.studio.subdomain === requestedSubdomain
    )
    if (!hasStudioStaffScope && (!hasPublicStudioScope || !course.isPublished)) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 })
    }

    const disabledResponse = await requireStudioFeatureGate(course.studioId, "vaultEnabled", "Vault")
    if (disabledResponse) return disabledResponse

    const clientIdentity =
      hasPublicStudioScope && requestedSubdomain
        ? await verifyClientTokenFromRequest(request, requestedSubdomain)
        : null
    const publicClientId =
      clientIdentity?.studioId === course.studioId
        ? clientIdentity.clientId
        : null

    // Check if user is enrolled
    let enrollment = null
    let hasSubscriptionAccess = false
    
    if (session?.user && hasStudioStaffScope) {
      // Build enrollment query conditions
      const enrollmentConditions = []
      if (session.user.teacherId) {
        enrollmentConditions.push({ teacherId: session.user.teacherId })
      }
      enrollmentConditions.push({ userId: session.user.id })
      
      enrollment = await db.vaultEnrollment.findFirst({
        where: {
          courseId,
          course: { pricingType: "FREE" },
          OR: enrollmentConditions,
          status: { in: ["ACTIVE", "COMPLETED"] },
          AND: [
            {
              OR: [
                { expiresAt: null },
                { expiresAt: { gt: new Date() } },
              ],
            },
          ],
        },
        include: {
          progress: true
        }
      })
      
      // If not directly enrolled, check for subscription access
      if (!enrollment && course.includeInSubscription) {
        const subscriptionConditions = []
        if (session.user.teacherId) {
          subscriptionConditions.push({ teacherId: session.user.teacherId })
        }
        subscriptionConditions.push({ userId: session.user.id })
        
        const activeSubscription = await db.vaultSubscriber.findFirst({
          where: {
            plan: {
              studioId: course.studioId,
              ...(course.audience === "ALL" ? {} : { audience: course.audience }),
            },
            ...currentVaultSubscriptionAccessWhere(),
            OR: subscriptionConditions
          }
        })
        
        if (activeSubscription) {
          hasSubscriptionAccess = true

          const enrollmentIdentity = session.user.teacherId
            ? { teacherId: session.user.teacherId }
            : { userId: session.user.id }
          const previousEnrollment = await db.vaultEnrollment.findFirst({
            where: { courseId, ...enrollmentIdentity },
            include: { progress: true },
          })

          if (previousEnrollment) {
            enrollment = await db.vaultEnrollment.update({
              where: { id: previousEnrollment.id },
              data: {
                status:
                  previousEnrollment.status === "COMPLETED" ? "COMPLETED" : "ACTIVE",
                expiresAt: activeSubscription.currentPeriodEnd,
                subscriptionId: activeSubscription.id,
                subscriptionStatus: activeSubscription.status,
              },
              include: { progress: true },
            })
          } else {
            enrollment = await db.vaultEnrollment.create({
              data: {
                courseId,
                ...enrollmentIdentity,
                status: "ACTIVE",
                paidAmount: 0,
                expiresAt: activeSubscription.currentPeriodEnd,
                subscriptionId: activeSubscription.id,
                subscriptionStatus: activeSubscription.status,
              },
              include: { progress: true },
            })

            await db.vaultCourse.update({
              where: { id: courseId },
              data: { enrollmentCount: { increment: 1 } }
            })
          }
        }
      }
    } else if (publicClientId) {
      const candidate = await db.vaultEnrollment.findUnique({
        where: {
          courseId_clientId: { courseId, clientId: publicClientId },
        },
        include: { progress: true },
      })
      const candidateIsCurrent = Boolean(
        candidate &&
          (candidate.status === "ACTIVE" || candidate.status === "COMPLETED") &&
          (!candidate.expiresAt || candidate.expiresAt > new Date())
      )
      if (candidate && candidateIsCurrent && course.pricingType === "FREE") {
        enrollment = candidate
      } else if (candidate && candidateIsCurrent && candidate.transactionId) {
        const paymentId = parseVaultCoursePaymentReference(
          candidate.transactionId
        )
        const payment = paymentId
          ? await db.payment.findFirst({
              where: {
                id: paymentId,
                studioId: course.studioId,
                clientId: publicClientId,
                status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] },
                providerAccountId: { not: null },
                providerTransactionId: { not: null },
              },
              select: { id: true },
            })
          : null
        if (payment) enrollment = candidate
      }

      if (!enrollment && course.includeInSubscription) {
        const activeSubscription = await db.vaultSubscriber.findFirst({
          where: {
            clientId: publicClientId,
            plan: {
              studioId: course.studioId,
              ...(course.audience === "ALL"
                ? {}
                : { audience: course.audience }),
            },
            ...currentVaultSubscriptionAccessWhere(),
          },
        })
        if (activeSubscription) {
          hasSubscriptionAccess = true
          if (candidate) {
            enrollment = await db.vaultEnrollment.update({
              where: { id: candidate.id },
              data: {
                status:
                  candidate.status === "COMPLETED" ? "COMPLETED" : "ACTIVE",
                expiresAt: activeSubscription.currentPeriodEnd,
                subscriptionId: activeSubscription.id,
                subscriptionStatus: activeSubscription.status,
              },
              include: { progress: true },
            })
          } else {
            enrollment = await db.vaultEnrollment.create({
              data: {
                courseId,
                clientId: publicClientId,
                status: "ACTIVE",
                paidAmount: 0,
                expiresAt: activeSubscription.currentPeriodEnd,
                subscriptionId: activeSubscription.id,
                subscriptionStatus: activeSubscription.status,
              },
              include: { progress: true },
            })
            await db.vaultCourse.update({
              where: { id: courseId },
              data: { enrollmentCount: { increment: 1 } },
            })
          }
        }
      }
    }

    // Count total lessons
    const totalLessons = course.modules.reduce(
      (sum, mod) => sum + mod.lessons.length,
      0
    )

    const hasProtectedContentAccess =
      course.pricingType === "FREE" ||
      hasStudioStaffScope ||
      Boolean(enrollment) ||
      hasSubscriptionAccess
    const responseCourse = hasProtectedContentAccess
      ? course
      : {
          ...course,
          modules: course.modules.map((module) => ({
            ...module,
            lessons: module.lessons.map((lesson) =>
              lesson.isPreview
                ? lesson
                : {
                    ...lesson,
                    videoUrl: null,
                    pdfUrl: null,
                    textContent: null,
                    resources: [],
                  }
            ),
          })),
        }

    return NextResponse.json({
      ...responseCourse,
      totalLessons,
      enrollment,
      isEnrolled: !!enrollment,
      hasSubscriptionAccess
    })
  } catch (error) {
    console.error("Failed to fetch course:", error)
    return NextResponse.json({ error: "Failed to fetch course" }, { status: 500 })
  }
}

// PATCH - Update a course
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ courseId: string }> }
) {
  const { courseId } = await params
  const session = await getSession()

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "vaultEnabled", "Vault")
  if (disabledResponse) return disabledResponse

  try {
    // Verify ownership
    const course = await db.vaultCourse.findFirst({
      where: {
        id: courseId,
        studioId: session.user.studioId
      }
    })

    if (!course) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 })
    }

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
      includeInSubscription,
      isPublished,
      isFeatured
    } = body

    const updatedCourse = await db.vaultCourse.update({
      where: { id: courseId },
      data: {
        ...(title !== undefined && { title }),
        ...(subtitle !== undefined && { subtitle }),
        ...(description !== undefined && { description }),
        ...(thumbnailUrl !== undefined && { thumbnailUrl }),
        ...(coverPlaceholderText !== undefined && { coverPlaceholderText }),
        ...(promoVideoUrl !== undefined && { promoVideoUrl }),
        ...(audience !== undefined && { audience }),
        ...(category !== undefined && { category }),
        ...(tags !== undefined && { tags }),
        ...(difficulty !== undefined && { difficulty }),
        ...(pricingType !== undefined && { pricingType }),
        ...(price !== undefined && { price }),
        ...(currency !== undefined && { currency }),
        ...(subscriptionInterval !== undefined && { subscriptionInterval }),
        ...(subscriptionPrice !== undefined && { subscriptionPrice }),
        ...(accessType !== undefined && { accessType }),
        ...(accessDays !== undefined && { accessDays }),
        ...(dripIntervalDays !== undefined && { dripIntervalDays }),
        ...(hasLiveEvents !== undefined && { hasLiveEvents }),
        ...(hasCertificate !== undefined && { hasCertificate }),
        ...(affiliateEnabled !== undefined && { affiliateEnabled }),
        ...(affiliateCommission !== undefined && { affiliateCommission }),
        ...(includeInSubscription !== undefined && { includeInSubscription }),
        ...(isPublished !== undefined && { 
          isPublished,
          publishedAt: isPublished && !course.isPublished ? new Date() : course.publishedAt
        }),
        ...(isFeatured !== undefined && { isFeatured })
      },
      include: {
        studio: { select: { id: true, name: true } },
        creator: {
          include: {
            user: { select: { firstName: true, lastName: true } }
          }
        },
        instructors: {
          include: {
            teacher: {
              include: {
                user: { select: { firstName: true, lastName: true } }
              }
            }
          }
        }
      }
    })

    // Note: Community chat is now subscription-tier only, not per-course

    return NextResponse.json(updatedCourse)
  } catch (error) {
    console.error("Failed to update course:", error)
    return NextResponse.json({ error: "Failed to update course" }, { status: 500 })
  }
}

// DELETE - Delete a course
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ courseId: string }> }
) {
  const { courseId } = await params
  const session = await getSession()

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "vaultEnabled", "Vault")
  if (disabledResponse) return disabledResponse

  try {
    // Verify ownership
    const course = await db.vaultCourse.findFirst({
      where: {
        id: courseId,
        studioId: session.user.studioId
      },
      include: {
        _count: { select: { enrollments: true } }
      }
    })

    if (!course) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 })
    }

    // Don't allow deletion if there are enrollments
    if (course._count.enrollments > 0) {
      return NextResponse.json(
        { error: "Cannot delete course with active enrollments" },
        { status: 400 }
      )
    }

    await db.vaultCourse.delete({
      where: { id: courseId }
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Failed to delete course:", error)
    return NextResponse.json({ error: "Failed to delete course" }, { status: 500 })
  }
}






