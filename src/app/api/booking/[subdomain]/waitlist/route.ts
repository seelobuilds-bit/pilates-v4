import { NextRequest, NextResponse } from "next/server"
import { isCancelledByStudio } from "@/lib/class-capacity"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { sendWaitlistNotificationEmail } from "@/lib/email"
import { lockClassSession } from "@/lib/db-locks"
import { buildWaitlistClaimUrl } from "@/lib/studio-links"
import {
  getClassAvailabilityWithWaitlist,
  getValidWaitlistClaim,
  normalizeWaitingPositions,
  processWaitlistQueue,
} from "@/lib/waitlist"
import {
  clientHasActiveMembershipForBookingWindow,
  getBookingStartDate,
  getEffectiveMaxAdvanceBookingDays,
  isInstantWithinAdvanceBookingWindow,
} from "@/lib/booking-window"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import { privateJson } from "@/lib/private-api-response"
import { verifyClassBookingLink } from "@/lib/class-booking-link"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"

async function notifyPromotedWaitlistClient(args: {
  subdomain: string
  requestOrigin?: string | null
  studioId: string
  studioName: string
  promoted: {
    id: string
    position: number
    expiresAt?: Date | null
    client: {
      id: string
      email: string
      phone: string | null
      firstName: string
    }
    classSession: {
      id: string
      startTime: Date
      timezone?: string | null
      classType: {
        name: string
      }
      teacher: {
        user: {
          firstName: string
          lastName: string
        }
      }
      location: {
        name: string
        timezone?: string | null
      }
    }
  }
}) {
  await sendWaitlistNotificationEmail({
    studioId: args.studioId,
    studioName: args.studioName,
    clientId: args.promoted.client.id,
    clientEmail: args.promoted.client.email,
    clientPhone: args.promoted.client.phone,
    clientName: args.promoted.client.firstName,
    className: args.promoted.classSession.classType.name,
    teacherName: `${args.promoted.classSession.teacher.user.firstName} ${args.promoted.classSession.teacher.user.lastName}`,
    locationName: args.promoted.classSession.location.name,
    startTime: args.promoted.classSession.startTime,
    timeZone: args.promoted.classSession.timezone || args.promoted.classSession.location.timezone || undefined,
    position: args.promoted.position,
    claimUrl: buildWaitlistClaimUrl({
      subdomain: args.subdomain,
      waitlistId: args.promoted.id,
      requestOrigin: args.requestOrigin,
    }),
    expiresAt: args.promoted.expiresAt,
    classSessionId: args.promoted.classSession.id,
  })
}

async function notifyWaitlistClients(args: {
  subdomain: string
  requestOrigin?: string | null
  studioId: string
  studioName: string
  notified: Parameters<typeof notifyPromotedWaitlistClient>[0]["promoted"][]
}) {
  await Promise.all(
    args.notified.map((promoted) =>
      notifyPromotedWaitlistClient({
        subdomain: args.subdomain,
        requestOrigin: args.requestOrigin,
        studioId: args.studioId,
        studioName: args.studioName,
        promoted,
      })
    )
  )
}

// POST - Join waitlist for a class
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        country: true,
        timezone: true,
        appConfig: { select: { bookingFlowConfig: true } },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return NextResponse.json({ error: "Please sign in to join waitlist" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const body = await request.json()
    const classSessionId = typeof body?.classSessionId === "string" ? body.classSessionId : ""

    if (!classSessionId) {
      return NextResponse.json({ error: "Class session is required" }, { status: 400 })
    }

    const result = await db.$transaction(async (tx) => {
      await lockClassSession(tx, classSessionId)

      const classSession = await tx.classSession.findFirst({
        where: { id: classSessionId, studioId: studio.id },
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      })

      if (!classSession) return { kind: "NOT_FOUND" as const }
      if (isCancelledByStudio(classSession.notes)) return { kind: "CANCELLED" as const }
      if (new Date(classSession.startTime) < new Date()) return { kind: "STARTED" as const }

      const bookingWindowTimeZone = resolveClassSessionTimeZone({
        classSessionTimeZone: classSession.timezone,
        locationTimeZone: classSession.location.timezone,
        studioTimeZone: studio.timezone,
        country: studio.country,
      })
      const hasActiveMembership = await clientHasActiveMembershipForBookingWindow(tx, {
        studioId: studio.id,
        clientId: decoded.clientId,
        locationId: classSession.location.id,
      })
      const maxAdvanceBookingDays = getEffectiveMaxAdvanceBookingDays(studio.appConfig?.bookingFlowConfig, {
        hasActiveMembership,
      })
      // A staff "Copy booking link" for this class may open it early (for the waitlist too).
      const windowOpenedByBookingLink = verifyClassBookingLink({
        studioId: studio.id,
        classSessionId: classSession.id,
        code: body?.bookingLinkCode,
      })
      // Events can be booked (and waitlisted) as far ahead as they are scheduled.
      const isEventClass = classEventSettingsFromConfig(classSession.classType.bookingFlowConfig).isEvent
      if (!windowOpenedByBookingLink && !isEventClass && !isInstantWithinAdvanceBookingWindow({
        instant: classSession.startTime,
        timeZone: bookingWindowTimeZone,
        maxAdvanceBookingDays,
        bookingStartDate: getBookingStartDate(studio.appConfig?.bookingFlowConfig),
      })) {
        return { kind: "OUTSIDE_BOOKING_WINDOW" as const }
      }

      const { notified } = await processWaitlistQueue(tx, {
        classSessionId: classSession.id,
        studioId: studio.id,
      })

      const existingWaitlist = await tx.waitlist.findUnique({
        where: {
          clientId_classSessionId: {
            clientId: decoded.clientId,
            classSessionId: classSession.id,
          },
        },
      })

      if (existingWaitlist?.status === "WAITING") {
        return { kind: "ALREADY_WAITING" as const, position: existingWaitlist.position }
      }

      if (existingWaitlist?.status === "NOTIFIED") {
        const activeClaim = await getValidWaitlistClaim(tx, {
          waitlistId: existingWaitlist.id,
          clientId: decoded.clientId,
          studioId: studio.id,
          classSessionId: classSession.id,
        })

        if (activeClaim) {
          return { kind: "ALREADY_NOTIFIED" as const, entry: activeClaim }
        }
      }

      const availability = await getClassAvailabilityWithWaitlist(tx, classSession.id)
      if (!availability || !availability.isFull) {
        return { kind: "HAS_SPOTS" as const, spotsLeft: availability?.spotsLeft ?? classSession.capacity }
      }

      await normalizeWaitingPositions(tx, classSession.id)
      const waitingCount = await tx.waitlist.count({
        where: {
          classSessionId: classSession.id,
          status: "WAITING",
        },
      })
      const nextPosition = waitingCount + 1

      const entry = existingWaitlist
        ? await tx.waitlist.update({
            where: { id: existingWaitlist.id },
            data: {
              status: "WAITING",
              position: nextPosition,
              notifiedAt: null,
              expiresAt: null,
            },
            include: {
              classSession: {
                include: {
                  classType: true,
                  teacher: { include: { user: true } },
                  location: true,
                },
              },
            },
          })
        : await tx.waitlist.create({
            data: {
              studioId: studio.id,
              clientId: decoded.clientId,
              classSessionId: classSession.id,
              position: nextPosition,
              status: "WAITING",
            },
            include: {
              classSession: {
                include: {
                  classType: true,
                  teacher: { include: { user: true } },
                  location: true,
                },
              },
            },
          })

      return {
        kind: "JOINED" as const,
        entry,
        position: nextPosition,
        totalOnWaitlist: nextPosition,
        notified,
      }
    })

    if (result.kind === "NOT_FOUND") {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }
    if (result.kind === "CANCELLED") {
      return NextResponse.json({ error: "This class has been cancelled by the studio" }, { status: 400 })
    }
    if (result.kind === "STARTED") {
      return NextResponse.json({ error: "This class has already started" }, { status: 400 })
    }
    if (result.kind === "OUTSIDE_BOOKING_WINDOW") {
      return NextResponse.json({ error: "This class is outside the studio booking window" }, { status: 400 })
    }
    if (result.kind === "ALREADY_WAITING") {
      return NextResponse.json(
        {
          error: "You are already on the waitlist for this class",
          position: result.position,
        },
        { status: 400 }
      )
    }
    if (result.kind === "ALREADY_NOTIFIED") {
      return NextResponse.json(
        {
          error: "You already have a waitlist spot ready to claim",
          waitlistId: result.entry.id,
          canClaim: true,
          expiresAt: result.entry.expiresAt,
        },
        { status: 400 }
      )
    }
    if (result.kind === "HAS_SPOTS") {
      return NextResponse.json(
        {
          error: "Class has available spots. Please book directly.",
          spotsLeft: result.spotsLeft,
        },
        { status: 400 }
      )
    }

    if (result.notified.length > 0) {
      void notifyWaitlistClients({
        subdomain,
        requestOrigin: request.nextUrl.origin,
        studioId: studio.id,
        studioName: studio.name,
        notified: result.notified,
      }).catch((emailError) => {
        console.error("Failed to send waitlist notification after waitlist join:", emailError)
      })
    }

    return NextResponse.json({
      success: true,
      waitlistId: result.entry.id,
      position: result.position,
      totalOnWaitlist: result.totalOnWaitlist,
      classDetails: {
        name: result.entry.classSession.classType.name,
        startTime: result.entry.classSession.startTime,
        timeZone: result.entry.classSession.timezone || result.entry.classSession.location.timezone,
        location: result.entry.classSession.location.name,
        teacher: `${result.entry.classSession.teacher.user.firstName} ${result.entry.classSession.teacher.user.lastName}`,
      },
      message: `You are #${result.position} on the waitlist. We'll notify you if a spot opens up.`,
    })
  } catch (error) {
    console.error("Waitlist join error:", error)
    return NextResponse.json({ error: "Failed to join waitlist" }, { status: 500 })
  }
}

// GET - Get client's waitlist entries
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true, name: true },
    })

    if (!studio) {
      return privateJson({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return privateJson({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return privateJson({ error: "Invalid token" }, { status: 401 })
    }

    // Only classes still to come can have a spot worth announcing.
    const currentEntries = await db.waitlist.findMany({
      where: {
        clientId: decoded.clientId,
        studioId: studio.id,
        status: { in: ["WAITING", "NOTIFIED"] },
        classSession: { startTime: { gt: new Date() } },
      },
      select: { classSessionId: true },
    })

    const classSessionIds = [...new Set(currentEntries.map((entry) => entry.classSessionId))]
    for (const classSessionId of classSessionIds) {
      const result = await db.$transaction(async (tx) => {
        await lockClassSession(tx, classSessionId)
        return processWaitlistQueue(tx, { classSessionId, studioId: studio.id })
      })

      if (result.notified.length > 0) {
        void notifyWaitlistClients({
          subdomain,
          requestOrigin: request.nextUrl.origin,
          studioId: studio.id,
          studioName: studio.name,
          notified: result.notified,
        }).catch((emailError) => {
          console.error("Failed to send waitlist notification while fetching waitlist:", emailError)
        })
      }
    }

    const waitlistEntries = await db.waitlist.findMany({
      where: {
        clientId: decoded.clientId,
        studioId: studio.id,
        status: { in: ["WAITING", "NOTIFIED"] },
      },
      include: {
        classSession: {
          include: {
            classType: true,
            teacher: { include: { user: true } },
            location: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    })

    return privateJson(
      waitlistEntries.map((entry) => ({
        id: entry.id,
        position: entry.position,
        status: entry.status,
        notifiedAt: entry.notifiedAt,
        expiresAt: entry.expiresAt,
        canClaim: entry.status === "NOTIFIED",
        createdAt: entry.createdAt,
        classSession: {
          id: entry.classSession.id,
          startTime: entry.classSession.startTime,
          endTime: entry.classSession.endTime,
          classType: entry.classSession.classType.name,
          teacher: `${entry.classSession.teacher.user.firstName} ${entry.classSession.teacher.user.lastName}`,
          location: entry.classSession.location.name,
        },
      }))
    )
  } catch (error) {
    console.error("Waitlist fetch error:", error)
    return privateJson({ error: "Failed to fetch waitlist" }, { status: 500 })
  }
}

// DELETE - Leave waitlist
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const { searchParams } = new URL(request.url)
    const waitlistId = searchParams.get("id")

    if (!waitlistId) {
      return NextResponse.json({ error: "Waitlist ID required" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true, name: true },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    const waitlistEntry = await db.waitlist.findFirst({
      where: {
        id: waitlistId,
        clientId: decoded.clientId,
        studioId: studio.id,
      },
    })

    if (!waitlistEntry) {
      return NextResponse.json({ error: "Waitlist entry not found" }, { status: 404 })
    }

    if (waitlistEntry.status !== "WAITING" && waitlistEntry.status !== "NOTIFIED") {
      return NextResponse.json({ error: "Cannot cancel this waitlist entry" }, { status: 400 })
    }

    const result = await db.$transaction(async (tx) => {
      await lockClassSession(tx, waitlistEntry.classSessionId)

      await tx.waitlist.update({
        where: { id: waitlistId },
        data: { status: "CANCELLED", expiresAt: null },
      })

      await normalizeWaitingPositions(tx, waitlistEntry.classSessionId)

      return processWaitlistQueue(tx, {
        classSessionId: waitlistEntry.classSessionId,
        studioId: studio.id,
      })
    })

    if (result.notified.length > 0) {
      void notifyWaitlistClients({
        subdomain,
        requestOrigin: request.nextUrl.origin,
        studioId: studio.id,
        studioName: studio.name,
        notified: result.notified,
      }).catch((emailError) => {
        console.error("Failed to send waitlist notification after waitlist cancellation:", emailError)
      })
    }

    return NextResponse.json({
      success: true,
      message: "Removed from waitlist",
    })
  } catch (error) {
    console.error("Waitlist leave error:", error)
    return NextResponse.json({ error: "Failed to leave waitlist" }, { status: 500 })
  }
}
