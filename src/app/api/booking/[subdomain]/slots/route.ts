import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { sendWaitlistNotificationEmail } from "@/lib/email"
import { lockClassSession } from "@/lib/db-locks"
import { buildWaitlistClaimUrl } from "@/lib/studio-links"
import {
  getZonedDayRangeUtc,
  isDateOnly,
  resolveLocationTimeZone,
  resolveStudioTimeZone,
  zonedDateTimeToUtc,
} from "@/lib/timezone"
import { getClassAvailabilityWithWaitlist, processWaitlistQueue } from "@/lib/waitlist"
import {
  presentClassTypeName,
  presentTeacher,
  resolveBookingFlowPresentationConfig,
} from "@/lib/booking-flow-presentation"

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
    const presentation = resolveBookingFlowPresentationConfig(studio.appConfig?.bookingFlowConfig)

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

    const sessions = classSessionId
      ? await db.classSession.findMany({
          where: {
            id: classSessionId,
            studioId: studio.id,
            startTime: { gte: new Date() },
          },
          include: {
            teacher: {
              include: {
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
              },
            },
            location: true,
            _count: {
              select: {
                bookings: {
                  where: { status: { in: ["CONFIRMED", "PENDING"] } },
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
            ...(locationId ? { locationId } : {}),
            ...(classTypeId ? { classTypeId } : {}),
            ...(teacherId ? { teacherId } : {}),
          },
          include: {
            teacher: {
              include: {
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
              },
            },
            location: true,
            _count: {
              select: {
                bookings: {
                  where: { status: { in: ["CONFIRMED", "PENDING"] } },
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
          ? db.teacher.findUnique({ where: { id: teacherId }, include: { user: { select: { firstName: true, lastName: true } } } })
          : db.teacher.findFirst({ where: { studioId: studio.id }, include: { user: { select: { firstName: true, lastName: true } } } }),
        classTypeId
          ? db.classType.findUnique({ where: { id: classTypeId }, select: { id: true, name: true, description: true, duration: true, price: true, bookingFlowConfig: true } })
          : db.classType.findFirst({ where: { studioId: studio.id }, select: { id: true, name: true, description: true, duration: true, price: true, bookingFlowConfig: true } }),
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

    const sessionRows = await Promise.all(
      sessions.map(async (session) => {
        const result = await db.$transaction(async (tx) => {
          await lockClassSession(tx, session.id)
          const { notified } = await processWaitlistQueue(tx, {
            classSessionId: session.id,
            studioId: studio.id,
          })
          const availability = await getClassAvailabilityWithWaitlist(tx, session.id)
          const waitlistCount = await tx.waitlist.count({
            where: {
              classSessionId: session.id,
              status: "WAITING",
            },
          })

          return {
            notified,
            availability,
            waitlistCount,
          }
        })

        if (result.notified.length > 0) {
          void Promise.all(
            result.notified.map((entry) =>
              sendWaitlistNotificationEmail({
            studioId: studio.id,
            studioName: studio.name,
            clientId: entry.client.id,
            clientEmail: entry.client.email,
            clientPhone: entry.client.phone,
            clientName: entry.client.firstName,
            className: entry.classSession.classType.name,
            teacherName: `${entry.classSession.teacher.user.firstName} ${entry.classSession.teacher.user.lastName}`,
            locationName: entry.classSession.location.name,
            startTime: entry.classSession.startTime,
            timeZone: entry.classSession.timezone || entry.classSession.location.timezone || undefined,
            position: entry.position,
            claimUrl: buildWaitlistClaimUrl({
              subdomain,
              waitlistId: entry.id,
              requestOrigin: request.nextUrl.origin,
            }),
            expiresAt: entry.expiresAt,
              })
            )
          ).catch((emailError) => {
            console.error("Failed to send waitlist notification from slots route:", emailError)
          })
        }

        return {
          session,
          availability: result.availability,
          waitlistCount: result.waitlistCount,
        }
      })
    )

    return NextResponse.json(
      sessionRows.map(({ session, availability, waitlistCount }) => {
        const spotsLeft = availability?.spotsLeft ?? Math.max(0, session.capacity - session._count.bookings)
        const isFull = availability?.isFull ?? spotsLeft <= 0
        return {
          id: session.id,
          startTime: session.startTime,
          endTime: session.endTime,
          timezone: session.timezone,
          teacher: presentTeacher(session.teacher, presentation),
          classType: presentClassTypeName(session.classType, presentation),
          location: session.location,
          capacity: session.capacity,
          spotsLeft: Math.max(0, spotsLeft),
          isFull,
          waitlistCount,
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
