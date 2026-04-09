import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { sendWaitlistNotificationEmail } from "@/lib/email"
import { lockClassSession } from "@/lib/db-locks"
import { getClassAvailabilityWithWaitlist, processWaitlistQueue } from "@/lib/waitlist"

const DEMO_SUBDOMAIN = (process.env.DEMO_STUDIO_SUBDOMAIN || "current-demo-admin").trim()
const DEMO_SUBDOMAINS = new Set([DEMO_SUBDOMAIN, "new-york-pilates-demo", "joy-pilates-demo"])

export const dynamic = "force-dynamic"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain }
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

    const sessions = classSessionId
      ? await db.classSession.findMany({
          where: {
            id: classSessionId,
            studioId: studio.id,
            startTime: { gte: new Date() },
          },
          include: {
            teacher: {
              select: {
                id: true, bio: true, profileImageUrl: true, specialties: true,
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
              ? {
                  gte: new Date(`${date}T00:00:00`),
                  lte: new Date(`${date}T23:59:59`),
                }
              : { gte: new Date() },
            ...(locationId ? { locationId } : {}),
            ...(classTypeId ? { classTypeId } : {}),
            ...(teacherId ? { teacherId } : {}),
            teacher: { isActive: true },
          },
          include: {
            teacher: {
              select: {
                id: true, bio: true, profileImageUrl: true, specialties: true,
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

    // Demo studios: skip heavy transaction/locking and return simple slot data
    if (sessions.length > 0 && DEMO_SUBDOMAINS.has(subdomain)) {
      return NextResponse.json(
        sessions.map((session) => {
          const bookedCount = session._count.bookings
          const spotsLeft = Math.max(0, session.capacity - bookedCount)
          return {
            id: session.id,
            startTime: session.startTime,
            endTime: session.endTime,
            timezone: session.timezone,
            teacher: session.teacher,
            classType: session.classType,
            location: session.location,
            capacity: session.capacity,
            spotsLeft,
            isFull: spotsLeft <= 0,
            waitlistCount: session._count.waitlists,
            canJoinWaitlist: spotsLeft <= 0,
          }
        }),
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      )
    }

    // Demo studio fallback: generate synthetic slots when none exist for the selected filters
    if (sessions.length === 0 && DEMO_SUBDOMAINS.has(subdomain) && !classSessionId && date) {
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
          const start = new Date(`${date}T00:00:00`)
          start.setHours(t.hour, t.minute, 0, 0)
          const end = new Date(start.getTime() + (classType.duration || 55) * 60 * 1000)
          return {
            id: `demo-synthetic-${date}-${i}`,
            startTime: start,
            endTime: end,
            timezone: null,
            teacher,
            classType,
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
          const { promoted } = await processWaitlistQueue(tx, {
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
            promoted,
            availability,
            waitlistCount,
          }
        })

        if (result.promoted) {
          void sendWaitlistNotificationEmail({
            studioId: studio.id,
            studioName: studio.name,
            clientId: result.promoted.client.id,
            clientEmail: result.promoted.client.email,
            clientPhone: result.promoted.client.phone,
            clientName: result.promoted.client.firstName,
            className: result.promoted.classSession.classType.name,
            teacherName: `${result.promoted.classSession.teacher.user.firstName} ${result.promoted.classSession.teacher.user.lastName}`,
            locationName: result.promoted.classSession.location.name,
            startTime: result.promoted.classSession.startTime,
            timeZone: result.promoted.classSession.timezone || result.promoted.classSession.location.timezone || undefined,
            position: result.promoted.position,
            claimUrl: `https://${subdomain}.thecurrent.app/book?claim=${result.promoted.id}`,
            expiresAt: result.promoted.expiresAt!,
          }).catch((emailError) => {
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
          teacher: session.teacher,
          classType: session.classType,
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
