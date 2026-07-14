import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildTeacherPerformanceSummary } from "@/lib/reporting/teacher-performance"
import { fetchTeacherPerformanceWindow } from "@/lib/reporting/teacher-performance-query"
import {
  addCountToMonthlyBuckets,
  buildMonthlyBucketLookup,
  buildMonthlyCountBuckets,
} from "@/lib/reporting/monthly"
import { getSession } from "@/lib/session"
import { formatTeacherReview } from "@/lib/teacher-reviews"
import { getDatePartsInTimeZone, getZonedDayRangeUtc, resolveStudioTimeZone } from "@/lib/timezone"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import type { BookingStatus } from "@prisma/client"
import { resolveProviderDefaultCurrency } from "@/lib/provider-default-currency"

const OCCUPIED_BOOKING_STATUSES: BookingStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]

export async function GET() {
  const session = await getSession()

  if (!session?.user?.teacherId || !session.user.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const teacherId = session.user.teacherId
    const studioId = session.user.studioId
    const moduleAccess = await getStudioModuleAccess(studioId)
    const now = new Date()
    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: {
        paymentProvider: true,
        stripeCurrency: true,
        timezone: true,
        country: true,
        paymentAccounts: {
          where: { provider: "RYFT", disabledAt: null },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            currency: true,
            locationId: true,
            isDefault: true,
            status: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
          },
        },
      },
    })
    const studioTimeZone = resolveStudioTimeZone({
      studioTimeZone: studio?.timezone,
      country: studio?.country,
    })
    const todayDate = getDatePartsInTimeZone(now, studioTimeZone).date
    const todayRange = getZonedDayRangeUtc(todayDate, studioTimeZone)
    const monthStartDate = `${todayDate.slice(0, 7)}-01`
    const startOfMonth = getZonedDayRangeUtc(monthStartDate, studioTimeZone).start
    const currentMonthNumber = Number(todayDate.slice(5, 7))
    const currentYear = Number(todayDate.slice(0, 4))
    const sixMonthStartMonth = currentMonthNumber - 5
    const sixMonthStartYear = sixMonthStartMonth <= 0 ? currentYear - 1 : currentYear
    const normalizedSixMonthStartMonth = ((sixMonthStartMonth + 11) % 12) + 1
    const sixMonthStartDate = `${sixMonthStartYear}-${String(normalizedSixMonthStartMonth).padStart(2, "0")}-01`
    const sixMonthWindowStart = getZonedDayRangeUtc(sixMonthStartDate, studioTimeZone).start

    const [upcomingClassesRaw, recentClasses, monthPerformance, sixMonthClasses, approvedReviews] = await Promise.all([
      db.classSession.findMany({
        where: {
          teacherId,
          studioId,
          startTime: {
            gte: todayRange.start,
            lte: todayRange.end
          }
        },
        include: {
          classType: true,
          location: true,
          bookings: {
            where: {
              status: { in: OCCUPIED_BOOKING_STATUSES },
            },
            select: {
              id: true,
              status: true,
              client: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  healthIssues: true,
                  classNotes: true
                }
              }
            }
          },
          _count: {
            select: {
              bookings: {
                where: { status: { in: OCCUPIED_BOOKING_STATUSES } },
              },
            },
          }
        },
        orderBy: { startTime: "asc" }
      }),
      db.classSession.findMany({
        where: {
          teacherId,
          studioId,
          startTime: {
            gte: startOfMonth,
            lt: now
          }
        },
        include: {
          classType: true,
          location: true,
          _count: {
            select: {
              bookings: {
                where: { status: { in: OCCUPIED_BOOKING_STATUSES } },
              },
            },
          }
        },
        orderBy: { startTime: "desc" },
        take: 5
      }),
      moduleAccess.teacherReportsEnabled
        ? fetchTeacherPerformanceWindow({
            studioId,
            teacherId,
            startDate: startOfMonth,
            endDate: now,
          })
        : Promise.resolve({ sessions: [], bookings: [] }),
      moduleAccess.teacherReportsEnabled
        ? db.classSession.findMany({
            where: {
              teacherId,
              studioId,
              startTime: {
                gte: sixMonthWindowStart,
                lt: now
              }
            },
            select: {
              startTime: true
            }
          })
        : Promise.resolve([]),
      moduleAccess.teacherReportsEnabled
        ? db.teacherReview.findMany({
            where: {
              studioId,
              teacherId,
              status: "APPROVED",
              rating: { not: null },
              publishedAt: { not: null },
            },
            include: {
              client: {
                select: {
                  firstName: true,
                  lastName: true,
                },
              },
            },
            orderBy: [{ publishedAt: "desc" }, { submittedAt: "desc" }],
            take: 6,
          })
        : Promise.resolve([]),
    ])

    const upcomingClasses = upcomingClassesRaw.map((classSession) => {
      const clientAlertCount = classSession.bookings.reduce((count, booking) => {
        const healthIssues = booking.client.healthIssues?.trim()
        const classNotes = booking.client.classNotes?.trim()
        return healthIssues || classNotes ? count + 1 : count
      }, 0)

      return {
        ...classSession,
        clientAlertCount
      }
    })

    const performance = moduleAccess.teacherReportsEnabled
      ? buildTeacherPerformanceSummary(monthPerformance.sessions, monthPerformance.bookings, 0)
      : {
          totalClasses: recentClasses.length,
          totalStudents: recentClasses.reduce((sum, classSession) => sum + classSession._count.bookings, 0),
          revenue: 0,
          retentionRate: 0,
          avgFillRate: 0,
          avgClassSize: 0,
          completionRate: 0,
          topClasses: [],
        }
    const approvedRatings = approvedReviews
      .map((review) => review.rating)
      .filter((rating): rating is number => typeof rating === "number" && rating > 0)
    const avgRating =
      approvedRatings.length > 0
        ? Number((approvedRatings.reduce((sum, rating) => sum + rating, 0) / approvedRatings.length).toFixed(1))
        : null

    const monthlyClasses = buildMonthlyCountBuckets(todayRange.start, 6)
    const monthlyClassesLookup = buildMonthlyBucketLookup(monthlyClasses)
    for (const classSession of sixMonthClasses) {
      addCountToMonthlyBuckets(monthlyClassesLookup, new Date(classSession.startTime))
    }

    return NextResponse.json({
      currency: studio ? resolveProviderDefaultCurrency(studio) : "usd",
      totalClasses: performance.totalClasses,
      totalStudents: performance.totalStudents,
      avgRating,
      ratingDataAvailable: avgRating !== null,
      revenue: performance.revenue,
      retentionRate: performance.retentionRate,
      avgFillRate: performance.avgFillRate,
      avgClassSize: performance.avgClassSize,
      completionRate: performance.completionRate,
      monthlyClasses,
      topClasses: performance.topClasses,
      recentReviews: approvedReviews.map((review) =>
        formatTeacherReview({
          client: review.client,
          rating: review.rating,
          comment: review.comment,
          publishedAt: review.publishedAt,
          submittedAt: review.submittedAt,
          requestedAt: review.requestedAt,
        })
      ),
      upcomingClasses,
      recentClasses
    })
  } catch (error) {
    console.error("Failed to fetch teacher stats:", error)
    return NextResponse.json({ error: "Failed to fetch stats" }, { status: 500 })
  }
}



