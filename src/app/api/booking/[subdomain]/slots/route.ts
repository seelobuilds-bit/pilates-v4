import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { NOT_CANCELLED_BY_STUDIO, PLACE_HOLDING_BOOKING_STATUSES } from "@/lib/class-capacity"
import {
  getZonedDayRangeUtc,
  isDateOnly,
  resolveLocationTimeZone,
  resolveStudioTimeZone,
  zonedDateTimeToUtc,
} from "@/lib/timezone"
import {
  presentClassTypeName,
  presentTeacher,
  resolveBookingFlowPresentationConfig,
} from "@/lib/booking-flow-presentation"
import {
  clientHasActiveMembershipForBookingWindow,
  getBookingStartDate,
  getEffectiveMaxAdvanceBookingDays,
  isDateWithinAdvanceBookingWindow,
} from "@/lib/booking-window"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { loadHiddenEventClassTypeIds } from "@/lib/class-event-visibility"
import { verifyClassBookingLink } from "@/lib/class-booking-link"

const DEMO_SUBDOMAIN = (process.env.DEMO_STUDIO_SUBDOMAIN || "current-demo-admin").trim()

export const dynamic = "force-dynamic"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      include: {
        appConfig: {
          select: {
            bookingFlowConfig: true,
          },
        },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const searchParams = request.nextUrl.searchParams
    const locationId = searchParams.get("locationId")
    const classTypeId = searchParams.get("classTypeId")
    const teacherId = searchParams.get("teacherId")
    const date = searchParams.get("date")
    const classSessionId = searchParams.get("classSessionId")
    // A staff "Copy booking link" (signed for this class) opens its class even when that class type
    // is hidden from the booking page in Booking flow settings; without this the link fell back to
    // the general booking flow. Hidden means "not listed", and checkout never refused them anyway.
    const openedBySignedLink = classSessionId
      ? verifyClassBookingLink({ studioId: studio.id, classSessionId, code: searchParams.get("link") })
      : false
    const presentation = resolveBookingFlowPresentationConfig(studio.appConfig?.bookingFlowConfig)
    const hiddenClassTypeIds = new Set(presentation.hiddenClassTypeIds)
    const hiddenTeacherIds = new Set(presentation.hiddenTeacherIds)

    if ((classTypeId && hiddenClassTypeIds.has(classTypeId)) || (teacherId && hiddenTeacherIds.has(teacherId))) {
      return NextResponse.json([], {
        headers: { "Cache-Control": "no-store, max-age=0" },
      })
    }

    // Events not also shown on the booking page stay off the timetable (their own link still opens them).
    const hiddenEventClassTypeIds = classSessionId ? [] : await loadHiddenEventClassTypeIds(studio.id)
    if (classTypeId && hiddenEventClassTypeIds.includes(classTypeId)) {
      return NextResponse.json([], {
        headers: { "Cache-Control": "no-store, max-age=0" },
      })
    }
    const listHiddenClassTypeIds = Array.from(new Set([...hiddenClassTypeIds, ...hiddenEventClassTypeIds]))

    if (date && !isDateOnly(date)) {
      return NextResponse.json({ error: "Invalid date. Use YYYY-MM-DD." }, { status: 400 })
    }

    const studioTimeZone = resolveStudioTimeZone({
      studioTimeZone: studio.timezone,
      country: studio.country,
    })
    const selectedLocation = locationId
      ? await db.location.findFirst({
          where: { id: locationId, studioId: studio.id },
          select: { timezone: true },
        })
      : null
    const slotTimeZone = resolveLocationTimeZone({
      locationTimeZone: selectedLocation?.timezone,
      studioTimeZone,
      country: studio.country,
    })
    const selectedDayRange = date ? getZonedDayRangeUtc(date, slotTimeZone) : null
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    const hasActiveMembership =
      decoded?.studioId === studio.id
        ? await clientHasActiveMembershipForBookingWindow(db, {
            studioId: studio.id,
            clientId: decoded.clientId,
            locationId,
          })
        : false
    const maxAdvanceBookingDays = getEffectiveMaxAdvanceBookingDays(studio.appConfig?.bookingFlowConfig, {
      hasActiveMembership,
    })
    const bookingStartDate = getBookingStartDate(studio.appConfig?.bookingFlowConfig)
    if (
      date &&
      !classSessionId &&
      !isDateWithinAdvanceBookingWindow({
        date,
        timeZone: slotTimeZone,
        maxAdvanceBookingDays,
        bookingStartDate,
      })
    ) {
      return NextResponse.json([], {
        headers: { "Cache-Control": "no-store, max-age=0" },
      })
    }

    const sessions = classSessionId
      ? await db.classSession.findMany({
          where: {
            id: classSessionId,
            studioId: studio.id,
            startTime: { gte: new Date() },
            ...NOT_CANCELLED_BY_STUDIO,
            ...(hiddenClassTypeIds.size > 0 && !openedBySignedLink
              ? { classTypeId: { notIn: Array.from(hiddenClassTypeIds) } }
              : {}),
          },
          include: {
            teacher: {
              select: {
                id: true,
                user: { select: { firstName: true, lastName: true } },
              },
            },
            classType: {
              select: {
                id: true,
                name: true,
                description: true,
                duration: true,
                price: true,
                bookingFlowConfig: true,
                imageUrl: true,
              },
            },
            location: true,
            _count: {
              select: {
                bookings: {
                  where: { status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } },
                },
                waitlists: {
                  where: { status: "WAITING" },
                },
              },
            },
          },
          take: 1,
        })
      : await db.classSession.findMany({
          where: {
            studioId: studio.id,
            startTime: date
              ? { gte: selectedDayRange!.start, lte: selectedDayRange!.end }
              : { gte: new Date() },
            ...NOT_CANCELLED_BY_STUDIO,
            ...(locationId ? { locationId } : {}),
            ...(classTypeId ? { classTypeId } : {}),
            ...(teacherId ? { teacherId } : {}),
            ...(listHiddenClassTypeIds.length > 0 && !classTypeId
              ? { classTypeId: { notIn: listHiddenClassTypeIds } }
              : {}),
          },
          include: {
            teacher: {
              select: {
                id: true,
                user: { select: { firstName: true, lastName: true } },
              },
            },
            classType: {
              select: {
                id: true,
                name: true,
                description: true,
                duration: true,
                price: true,
                bookingFlowConfig: true,
                imageUrl: true,
              },
            },
            location: true,
            _count: {
              select: {
                bookings: {
                  where: { status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } },
                },
                waitlists: {
                  where: { status: "WAITING" },
                },
              },
            },
          },
          orderBy: { startTime: "asc" },
          take: 20,
        })

    // Demo studio fallback: generate synthetic slots when none exist for the selected filters
    if (sessions.length === 0 && subdomain === DEMO_SUBDOMAIN && !classSessionId && date) {
      const [teacher, classType, location] = await Promise.all([
        teacherId
          ? db.teacher.findUnique({ where: { id: teacherId }, select: { id: true, user: { select: { firstName: true, lastName: true } } } })
          : db.teacher.findFirst({ where: { studioId: studio.id }, select: { id: true, user: { select: { firstName: true, lastName: true } } } }),
        classTypeId
          ? db.classType.findUnique({ where: { id: classTypeId }, select: { id: true, name: true, description: true, duration: true, price: true, bookingFlowConfig: true, imageUrl: true } })
          : db.classType.findFirst({ where: { studioId: studio.id }, select: { id: true, name: true, description: true, duration: true, price: true, bookingFlowConfig: true, imageUrl: true } }),
        locationId
          ? db.location.findUnique({ where: { id: locationId } })
          : db.location.findFirst({ where: { studioId: studio.id } }),
      ])

      if (teacher && classType && location) {
        const demoTimes = [
          { hour: 7, minute: 0 },
          { hour: 9, minute: 30 },
          { hour: 12, minute: 0 },
          { hour: 17, minute: 30 },
          { hour: 19, minute: 0 },
        ]
        const syntheticSlots = demoTimes.map((t, i) => {
          const start = zonedDateTimeToUtc({
            date,
            time: `${t.hour.toString().padStart(2, "0")}:${t.minute.toString().padStart(2, "0")}`,
            timeZone: slotTimeZone,
          })
          const end = new Date(start.getTime() + (classType.duration || 55) * 60 * 1000)
          return {
            id: `demo-synthetic-${date}-${i}`,
            startTime: start,
            endTime: end,
            timezone: null,
            teacher: presentTeacher(teacher, presentation),
            classType: presentClassTypeName(classType, presentation),
            location,
            capacity: 12,
            spotsLeft: 4 + (i % 5),
            isFull: false,
            waitlistCount: 0,
            canJoinWaitlist: false,
          }
        })
        return NextResponse.json(syntheticSlots, {
          headers: { "Cache-Control": "no-store, max-age=0" },
        })
      }
    }

    return NextResponse.json(
      sessions.map((session) => {
        const spotsLeft = Math.max(0, session.capacity - session._count.bookings)
        const isFull = spotsLeft <= 0
        return {
          id: session.id,
          startTime: session.startTime,
          endTime: session.endTime,
          timezone: session.timezone,
          teacher: presentTeacher(session.teacher, presentation),
          // The class a signed link was made for keeps its own name, even if it is hidden from the list.
          classType: presentClassTypeName(
            session.classType,
            openedBySignedLink ? { ...presentation, hiddenClassTypeIds: [] } : presentation
          ),
          location: session.location,
          capacity: session.capacity,
          spotsLeft: Math.max(0, spotsLeft),
          isFull,
          waitlistCount: session._count.waitlists,
          canJoinWaitlist: isFull
        }
      }),
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    )
  } catch (error) {
    console.error("Failed to fetch slots:", error)
    return NextResponse.json({ error: "Failed to fetch slots" }, { status: 500 })
  }
}
