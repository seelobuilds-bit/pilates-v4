import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveClassBookingFlow } from "@/lib/booking-flow-config"
import { presentClassTypeName, resolveBookingFlowPresentationConfig } from "@/lib/booking-flow-presentation"
import { parsePublicApiLimit, requirePublicApiAuth, withPublicApiHeaders } from "@/lib/public-api"

export async function GET(request: NextRequest) {
  const { auth, response } = await requirePublicApiAuth(request, "class-types.read")
  if (response || !auth) return withPublicApiHeaders(response!)

  const limit = parsePublicApiLimit(request.nextUrl.searchParams.get("limit"))
  const activeOnly = request.nextUrl.searchParams.get("active") !== "false"

  const [studio, classTypes] = await Promise.all([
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
    db.classType.findMany({
      where: {
        studioId: auth.studioId,
        ...(activeOnly ? { isActive: true } : {}),
      },
      take: limit,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        description: true,
        duration: true,
        capacity: true,
        price: true,
        isActive: true,
        bookingFlowConfig: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  ])

  const presentation = resolveBookingFlowPresentationConfig(studio?.appConfig?.bookingFlowConfig)

  return withPublicApiHeaders(
    NextResponse.json({
      data: classTypes.map((classType) => {
        const presentedClassType = presentClassTypeName(classType, presentation)
        return {
          ...presentedClassType,
          bookingFlowConfig: resolveClassBookingFlow({
            studioConfig: studio?.appConfig?.bookingFlowConfig,
            classOverride: classType.bookingFlowConfig,
          }),
        }
      }),
      meta: { limit },
    })
  )
}
