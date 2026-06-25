import { BookingStatus } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { getZonedDateFilterRangeUtc, resolveStudioTimeZone } from "@/lib/timezone"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import {
  presentClassTypeName,
  presentTeacherUser,
  resolveBookingFlowPresentationConfig,
} from "@/lib/booking-flow-presentation"

const DATE_ONLY_INPUT_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function getBookingFlowConfig(appConfig: unknown) {
  return appConfig && typeof appConfig === "object" && "bookingFlowConfig" in appConfig
    ? (appConfig as { bookingFlowConfig?: unknown }).bookingFlowConfig
    : undefined
}

function parseDateOrFallback(value: string | null, fallback: Date, timeZone: string) {
  if (!value) return fallback
  const range = getZonedDateFilterRangeUtc({ startDate: value, timeZone })
  if (range.gte) return range.gte
  if (DATE_ONLY_INPUT_PATTERN.test(value)) return fallback
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? fallback : parsed
}

function parseEndDateOrFallback(value: string | null, fallback: Date, timeZone: string) {
  if (!value) return fallback
  const range = getZonedDateFilterRangeUtc({ endDate: value, timeZone })
  if (range.lte) return range.lte
  if (DATE_ONLY_INPUT_PATTERN.test(value)) return fallback
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? fallback : parsed
}

function mapSession(session: {
  id: string
  startTime: Date
  endTime: Date
  capacity: number
  teacherId: string
  classType: { id: string; name: string; price: number }
  teacher: { user: { firstName: string; lastName: string } }
  location: { id: string; name: string }
  _count: { bookings: number }
}, presentation?: ReturnType<typeof resolveBookingFlowPresentationConfig>) {
  const classType = presentation ? presentClassTypeName(session.classType, presentation) : session.classType
  const teacherUser = presentation ? presentTeacherUser(session.teacher.user, presentation) : session.teacher.user

  return {
    id: session.id,
    startTime: session.startTime.toISOString(),
    endTime: session.endTime.toISOString(),
    capacity: session.capacity,
    bookedCount: session._count.bookings,
    classType: {
      id: session.classType.id,
      name: classType.name,
      price: session.classType.price,
    },
    teacher: {
      id: session.teacherId,
      firstName: teacherUser.firstName,
      lastName: teacherUser.lastName,
    },
    location: {
      id: session.location.id,
      name: session.location.name,
    },
  }
}

function resolveClientBookingAction(params: {
  startTime: Date
  capacity: number
  bookedCount: number
  classPrice: number
  clientCredits: number
  bookingStatus?: BookingStatus | null
}) {
  const classStartsInFuture = params.startTime > new Date()
  const hasActiveBooking =
    !!params.bookingStatus && params.bookingStatus !== "CANCELLED" && params.bookingStatus !== "NO_SHOW"
  const remainingSpots = Math.max(params.capacity - params.bookedCount, 0)
  const isFreeClass = params.classPrice <= 0
  const isPaidClass = params.classPrice > 0
  const hasCredits = params.clientCredits > 0
  const canBook = classStartsInFuture && remainingSpots > 0 && !hasActiveBooking && (isFreeClass || hasCredits)
  const canCheckoutOnWeb = classStartsInFuture && isPaidClass && remainingSpots > 0 && !hasActiveBooking && !hasCredits

  return {
    availableCredits: params.clientCredits,
    canBook,
    canCheckoutOnWeb,
    bookingActionLabel: canBook && isPaidClass ? "Use 1 credit" : canCheckoutOnWeb ? "Pay by card" : canBook ? "Book now" : null,
    bookingActionDescription:
      canBook && isPaidClass
        ? `${params.clientCredits} class credit${params.clientCredits === 1 ? "" : "s"} available. This booking will use 1 credit.`
        : canCheckoutOnWeb
          ? "No class credits available. Continue to payment to book."
          : null,
  }
}

export async function GET(request: NextRequest) {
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
    const studio = auth.studio
    const studioSummary = toMobileStudioSummary(studio)
    const presentation = resolveBookingFlowPresentationConfig(getBookingFlowConfig(studio.appConfig))
    const studioTimeZone = resolveStudioTimeZone({
      studioTimeZone: studio.timezone,
      country: studio.country,
    })

    const from = parseDateOrFallback(request.nextUrl.searchParams.get("from"), new Date(), studioTimeZone)
    const defaultTo = new Date(from)
    defaultTo.setDate(defaultTo.getDate() + 14)
    const to = parseEndDateOrFallback(request.nextUrl.searchParams.get("to"), defaultTo, studioTimeZone)
    const mode = request.nextUrl.searchParams.get("mode") || "booked"

    if (to < from) {
      return NextResponse.json({ error: "Invalid date range" }, { status: 400 })
    }

    if (decoded.role === "OWNER" || decoded.role === "TEACHER") {
      const sessions = await db.classSession.findMany({
        where: {
          studioId: studio.id,
          startTime: {
            gte: from,
            lte: to,
          },
          ...(decoded.role === "TEACHER" && decoded.teacherId ? { teacherId: decoded.teacherId } : {}),
        },
        include: {
          classType: {
            select: { id: true, name: true, price: true },
          },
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
          location: {
            select: { id: true, name: true },
          },
          _count: {
            select: { bookings: true },
          },
        },
        orderBy: { startTime: "asc" },
        take: 300,
      })

      return NextResponse.json({
        role: decoded.role,
        studio: studioSummary,
        from: from.toISOString(),
        to: to.toISOString(),
        mode,
        items: sessions.map((session) => mapSession(session)),
      })
    }

    const clientId = decoded.clientId || decoded.sub

    if (mode === "all") {
      const [sessions, bookings, client] = await Promise.all([
        db.classSession.findMany({
          where: {
            studioId: studio.id,
            startTime: {
              gte: from,
              lte: to,
            },
          },
          include: {
            classType: {
              select: { id: true, name: true, price: true },
            },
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
            location: {
              select: { id: true, name: true },
            },
            _count: {
              select: { bookings: true },
            },
          },
          orderBy: { startTime: "asc" },
          take: 300,
        }),
        db.booking.findMany({
          where: {
            studioId: studio.id,
            clientId,
            classSession: {
              startTime: {
                gte: from,
                lte: to,
              },
            },
          },
          select: {
            id: true,
            status: true,
            classSessionId: true,
          },
        }),
        getClientCreditSummary(db, {
          studio,
          studioId: studio.id,
          clientId,
        }),
      ])

      const bookingsBySession = new Map(bookings.map((booking) => [booking.classSessionId, booking]))
      const creditByLocation = new Map(client.balances.map((balance) => [balance.locationId, balance.credits]))

      return NextResponse.json({
        role: "CLIENT",
        studio: studioSummary,
        from: from.toISOString(),
        to: to.toISOString(),
        mode,
        items: sessions.map((session) => {
          const booking = bookingsBySession.get(session.id)
          const clientCredits = client.locationScoped
            ? creditByLocation.get(session.location.id) || 0
            : client.total
          return {
            ...mapSession(session, presentation),
            bookingId: booking?.id,
            bookingStatus: booking?.status,
            ...resolveClientBookingAction({
              startTime: session.startTime,
              capacity: session.capacity,
              bookedCount: session._count.bookings,
              classPrice: session.classType.price,
              clientCredits,
              bookingStatus: booking?.status,
            }),
          }
        }),
      })
    }

    const bookings = await db.booking.findMany({
      where: {
        studioId: studio.id,
        clientId,
        classSession: {
          startTime: {
            gte: from,
            lte: to,
          },
        },
      },
      include: {
        classSession: {
          include: {
            classType: {
              select: { id: true, name: true, price: true },
            },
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
            location: {
              select: { id: true, name: true },
            },
            _count: {
              select: { bookings: true },
            },
          },
        },
      },
      orderBy: {
        classSession: {
          startTime: "asc",
        },
      },
      take: 300,
    })

    return NextResponse.json({
      role: "CLIENT",
      studio: studioSummary,
      from: from.toISOString(),
      to: to.toISOString(),
      mode,
      items: bookings.map((booking) => ({
        ...mapSession(booking.classSession, presentation),
        bookingId: booking.id,
        bookingStatus: booking.status,
      })),
    })
  } catch (error) {
    console.error("Mobile schedule error:", error)
    return NextResponse.json({ error: "Failed to load schedule" }, { status: 500 })
  }
}
