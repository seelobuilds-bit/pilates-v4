import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { sendWaitlistNotificationEmail } from "@/lib/email"
import { lockClassSession } from "@/lib/db-locks"
import { getClassAvailabilityWithWaitlist, processWaitlistQueue } from "@/lib/waitlist"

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
              ? {
                  gte: new Date(`${date}T00:00:00`),
                  lte: new Date(`${date}T23:59:59`),
                }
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
