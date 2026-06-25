import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { presentTeacherUser, resolveBookingFlowPresentationConfig } from "@/lib/booking-flow-presentation"
import { parsePublicApiLimit, requirePublicApiAuth, withPublicApiHeaders } from "@/lib/public-api"

export async function GET(request: NextRequest) {
  const { auth, response } = await requirePublicApiAuth(request, "teachers.read")
  if (response || !auth) return withPublicApiHeaders(response!)

  const limit = parsePublicApiLimit(request.nextUrl.searchParams.get("limit"))
  const activeOnly = request.nextUrl.searchParams.get("active") !== "false"

  const [studio, teachers] = await Promise.all([
    db.studio.findUnique({
      where: { id: auth.studioId },
      select: {
        appConfig: {
          select: {
            bookingFlowConfig: true,
          },
        },
      },
    }),
    db.teacher.findMany({
      where: {
        studioId: auth.studioId,
        ...(activeOnly ? { isActive: true } : {}),
      },
      take: limit,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        isActive: true,
        specialties: true,
        createdAt: true,
        updatedAt: true,
        user: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
    }),
  ])
  const presentation = resolveBookingFlowPresentationConfig(studio?.appConfig?.bookingFlowConfig)

  return withPublicApiHeaders(
    NextResponse.json({
      data: teachers.map((teacher) => {
        const teacherUser = presentTeacherUser(teacher.user, presentation)
        return {
          id: teacher.id,
          firstName: teacherUser.firstName,
          lastName: teacherUser.lastName,
          email: teacher.user.email,
          isActive: teacher.isActive,
          specialties: teacher.specialties,
          createdAt: teacher.createdAt,
          updatedAt: teacher.updatedAt,
        }
      }),
      meta: { limit },
    })
  )
}
