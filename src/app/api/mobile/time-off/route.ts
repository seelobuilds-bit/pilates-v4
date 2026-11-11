import { NextRequest, NextResponse } from "next/server"
import { TeacherEngagementType, TimeOffRequestStatus, TimeOffRequestType } from "@prisma/client"
import { z } from "zod"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { recalculateTeacherTimeOffBalance } from "@/modules/employees/time-off/balance"
import { calculateRequestedDays } from "@/modules/employees/time-off/calculations"
import { getEffectiveTimeOffPolicy } from "@/modules/employees/time-off/policy"

function authError(reason: "missing_token" | "invalid_token" | "studio_not_found") {
  switch (reason) {
    case "missing_token":
      return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
    case "invalid_token":
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    default:
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
  }
}

const createRequestSchema = z.object({
  type: z.nativeEnum(TimeOffRequestType),
  startDate: z.string().min(1),
  endDate: z.string().min(1),
  isHalfDayStart: z.boolean().optional().default(false),
  isHalfDayEnd: z.boolean().optional().default(false),
  reasonText: z.string().min(2).max(2000),
})

function mapRequest(item: {
  id: string
  teacherId: string
  type: string
  status: string
  startDate: Date
  endDate: Date
  isHalfDayStart: boolean
  isHalfDayEnd: boolean
  reasonText: string
  adminNotes: string | null
  createdAt: Date
  approvedAt: Date | null
  teacher: {
    user: {
      firstName: string
      lastName: string
      email: string
    }
  }
}) {
  return {
    id: item.id,
    teacherId: item.teacherId,
    teacherName: `${item.teacher.user.firstName} ${item.teacher.user.lastName}`,
    teacherEmail: item.teacher.user.email,
    type: item.type,
    status: item.status,
    startDate: item.startDate.toISOString(),
    endDate: item.endDate.toISOString(),
    isHalfDayStart: item.isHalfDayStart,
    isHalfDayEnd: item.isHalfDayEnd,
    durationDays: calculateRequestedDays(
      item.startDate,
      item.endDate,
      item.isHalfDayStart,
      item.isHalfDayEnd
    ),
    reasonText: item.reasonText,
    adminNotes: item.adminNotes,
    createdAt: item.createdAt.toISOString(),
    approvedAt: item.approvedAt?.toISOString() ?? null,
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      return authError(auth.reason)
    }

    const decoded = auth.decoded
    // Time off is for the studio's staff. Members (CLIENT tokens) used to fall through to the
    // owner's view and could read every teacher's requests, including sick-leave reasons.
    if (decoded.role !== "OWNER" && decoded.role !== "TEACHER") {
      return NextResponse.json({ error: "Not allowed" }, { status: 403 })
    }
    const studio = auth.studio
    const studioSummary = toMobileStudioSummary(studio)
    const modules = await getStudioModuleAccess(studio.id)

    if (!modules.timeOffEnabled) {
      return NextResponse.json({ error: "Time Off module is disabled for this studio" }, { status: 403 })
    }

    const yearValue = Number(request.nextUrl.searchParams.get("year") || new Date().getUTCFullYear())
    const year = Number.isFinite(yearValue) ? yearValue : new Date().getUTCFullYear()
    const now = new Date()
    const nextThirtyDays = new Date(now)
    nextThirtyDays.setDate(nextThirtyDays.getDate() + 30)

    if (decoded.role === "TEACHER") {
      if (!decoded.teacherId) {
        return NextResponse.json({ error: "Teacher session invalid" }, { status: 401 })
      }

      const teacher = await db.teacher.findFirst({
        where: {
          id: decoded.teacherId,
          studioId: studio.id,
        },
        include: {
          user: {
            select: {
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
      })

      if (!teacher) {
        return NextResponse.json({ error: "Teacher not found" }, { status: 404 })
      }

      const requests = await db.timeOffRequest.findMany({
        where: {
          studioId: studio.id,
          teacherId: decoded.teacherId,
        },
        include: {
          teacher: {
            select: {
              user: {
                select: {
                  firstName: true,
                  lastName: true,
                  email: true,
                },
              },
            },
          },
        },
        orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
        take: 20,
      })

      if (teacher.engagementType === TeacherEngagementType.CONTRACTOR) {
        return NextResponse.json({
          role: "TEACHER",
          studio: studioSummary,
          teacher: {
            id: teacher.id,
            firstName: teacher.user.firstName,
            lastName: teacher.user.lastName,
            email: teacher.user.email,
            engagementType: teacher.engagementType,
          },
          isPaidLeaveTracked: false,
          balance: {
            year,
            annualLeaveEntitledDays: 0,
            annualLeaveUsedDays: 0,
            annualLeaveRemainingDays: 0,
            sickPaidEntitledDays: 0,
            sickPaidUsedDays: 0,
            sickPaidRemainingDays: 0,
          },
          requests: requests.map(mapRequest),
        })
      }

      const [balance, policy] = await Promise.all([
        recalculateTeacherTimeOffBalance({
          studioId: studio.id,
          teacherId: teacher.id,
          year,
        }),
        getEffectiveTimeOffPolicy(studio.id),
      ])

      return NextResponse.json({
        role: "TEACHER",
        studio: studioSummary,
        teacher: {
          id: teacher.id,
          firstName: teacher.user.firstName,
          lastName: teacher.user.lastName,
          email: teacher.user.email,
          engagementType: teacher.engagementType,
        },
        policy,
        isPaidLeaveTracked: true,
        balance: {
          ...balance,
          annualLeaveRemainingDays: Number((balance.annualLeaveEntitledDays - balance.annualLeaveUsedDays).toFixed(2)),
          sickPaidRemainingDays: Number((balance.sickPaidEntitledDays - balance.sickPaidUsedDays).toFixed(2)),
        },
        requests: requests.map(mapRequest),
      })
    }

    const [teacherCounts, pendingRequests, upcomingApproved] = await Promise.all([
      db.teacher.groupBy({
        by: ["engagementType"],
        where: {
          studioId: studio.id,
          isActive: true,
        },
        _count: {
          _all: true,
        },
      }),
      db.timeOffRequest.findMany({
        where: {
          studioId: studio.id,
          status: TimeOffRequestStatus.PENDING,
        },
        include: {
          teacher: {
            select: {
              user: {
                select: {
                  firstName: true,
                  lastName: true,
                  email: true,
                },
              },
            },
          },
        },
        orderBy: [{ startDate: "asc" }, { createdAt: "desc" }],
        take: 12,
      }),
      db.timeOffRequest.findMany({
        where: {
          studioId: studio.id,
          status: TimeOffRequestStatus.APPROVED,
          endDate: { gte: now },
          startDate: { lte: nextThirtyDays },
        },
        include: {
          teacher: {
            select: {
              user: {
                select: {
                  firstName: true,
                  lastName: true,
                  email: true,
                },
              },
            },
          },
        },
        orderBy: [{ startDate: "asc" }, { createdAt: "desc" }],
        take: 12,
      }),
    ])

    const employeesCount = teacherCounts.find((item) => item.engagementType === TeacherEngagementType.EMPLOYEE)?._count._all ?? 0
    const contractorsCount = teacherCounts.find((item) => item.engagementType === TeacherEngagementType.CONTRACTOR)?._count._all ?? 0

    return NextResponse.json({
      role: decoded.role,
      studio: studioSummary,
      summary: {
        pendingRequests: pendingRequests.length,
        approvedUpcoming: upcomingApproved.length,
        employeesCount,
        contractorsCount,
      },
      pendingRequests: pendingRequests.map(mapRequest),
      upcomingApproved: upcomingApproved.map(mapRequest),
    })
  } catch (error) {
    console.error("Mobile time-off error:", error)
    return NextResponse.json({ error: "Failed to load time off" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      return authError(auth.reason)
    }

    const decoded = auth.decoded
    const studio = auth.studio
    if (decoded.role !== "TEACHER" || !decoded.teacherId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const modules = await getStudioModuleAccess(studio.id)
    if (!modules.timeOffEnabled) {
      return NextResponse.json({ error: "Time Off module is disabled for this studio" }, { status: 403 })
    }

    const parsed = createRequestSchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request payload", details: parsed.error.flatten() }, { status: 400 })
    }

    const startDate = new Date(parsed.data.startDate)
    const endDate = new Date(parsed.data.endDate)
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
      return NextResponse.json({ error: "Invalid date range" }, { status: 400 })
    }

    const teacher = await db.teacher.findFirst({
      where: {
        id: decoded.teacherId,
        studioId: studio.id,
      },
      select: { id: true },
    })

    if (!teacher) {
      return NextResponse.json({ error: "Teacher not found" }, { status: 404 })
    }

    const created = await db.timeOffRequest.create({
      data: {
        studioId: studio.id,
        teacherId: decoded.teacherId,
        type: parsed.data.type,
        startDate,
        endDate,
        isHalfDayStart: parsed.data.isHalfDayStart,
        isHalfDayEnd: parsed.data.isHalfDayEnd,
        reasonText: parsed.data.reasonText.trim(),
      },
      include: {
        teacher: {
          select: {
            user: {
              select: {
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
      },
    })

    return NextResponse.json({
      request: mapRequest(created),
    })
  } catch (error) {
    console.error("Mobile time-off create error:", error)
    return NextResponse.json({ error: "Failed to create time off request" }, { status: 500 })
  }
}
