import { ClientCreditGrantKind, PrismaClient } from "@prisma/client"
import { sendSystemTemplateEmail } from "@/lib/email"
import { grantClientCredits } from "@/lib/location-scoped-credits"
import { formatDateInTimeZone, formatTimeInTimeZone, resolveClassSessionTimeZone } from "@/lib/timezone"

const ACTIVE_BOOKING_STATUSES = ["PENDING", "CONFIRMED"] as const

function appendAuditNote(existingNotes: string | null | undefined, audit: string, now: Date) {
  return existingNotes ? `${existingNotes}\n[${now.toISOString()}] ${audit}` : `[${now.toISOString()}] ${audit}`
}

function shouldGrantReplacementCredit(booking: {
  paidAmount: number | null
  paymentId: string | null
  creditLedger: { id: string }[]
}) {
  return Boolean(booking.paymentId) || (booking.paidAmount || 0) > 0 || booking.creditLedger.length > 0
}

export async function cancelClassSessionsForStudio(
  dbClient: PrismaClient,
  args: {
    studioId: string
    classSessionIds: string[]
    actorUserId?: string | null
    reason?: string | null
  }
) {
  const uniqueClassSessionIds = [...new Set(args.classSessionIds)].filter(Boolean)
  if (uniqueClassSessionIds.length === 0) {
    return {
      cancelledClasses: 0,
      deletedEmptyClasses: 0,
      cancelledBookings: 0,
      replacementCreditsGranted: 0,
      notifiedClients: 0,
      notifiedWaitlist: 0,
      notifiableBookings: [],
      notifiableWaitlists: [],
    }
  }

  const now = new Date()

  const sessions = await dbClient.classSession.findMany({
    where: {
      id: { in: uniqueClassSessionIds },
      studioId: args.studioId,
    },
    include: {
      studio: {
        select: {
          id: true,
          name: true,
          timezone: true,
          country: true,
          locationScopedCreditsEnabled: true,
        },
      },
      classType: { select: { name: true } },
      teacher: { include: { user: { select: { firstName: true, lastName: true } } } },
      location: { select: { id: true, name: true, timezone: true } },
      bookings: {
        where: { status: { in: [...ACTIVE_BOOKING_STATUSES] } },
        include: {
          client: { select: { id: true, email: true, firstName: true, lastName: true } },
          creditLedger: {
            where: {
              delta: { lt: 0 },
              reason: { in: ["booking", "mobile_booking"] },
            },
            select: { id: true },
            take: 1,
          },
        },
      },
      waitlists: {
        where: { status: { in: ["WAITING", "NOTIFIED"] } },
        include: {
          client: { select: { id: true, email: true, firstName: true, lastName: true } },
        },
      },
      _count: {
        select: {
          bookings: true,
          reviews: true,
          automationJobs: true,
          swapRequests: true,
        },
      },
    },
  })

  const foundIds = new Set(sessions.map((session) => session.id))
  const missingClassSessionIds = uniqueClassSessionIds.filter((id) => !foundIds.has(id))

  const notifiableBookings: Array<{
    bookingId: string
    clientId: string
    clientEmail: string
    clientName: string
    className: string
    date: string
    time: string
    locationName: string
    teacherName: string
    studioName: string
  }> = []
  const notifiableWaitlists: Array<{
    clientId: string
    clientEmail: string
    clientName: string
    className: string
    date: string
    time: string
    locationName: string
    teacherName: string
    studioName: string
  }> = []

  for (const session of sessions) {
    const timeZone = resolveClassSessionTimeZone({
      classSessionTimeZone: session.timezone,
      locationTimeZone: session.location.timezone,
      studioTimeZone: session.studio.timezone,
      country: session.studio.country,
    })
    const date = formatDateInTimeZone(session.startTime, timeZone, {
      weekday: "long",
      month: "long",
      day: "numeric",
    })
    const time = formatTimeInTimeZone(session.startTime, timeZone, { hour12: true })
    const teacherName = `${session.teacher.user.firstName} ${session.teacher.user.lastName}`

    for (const booking of session.bookings) {
      notifiableBookings.push({
        bookingId: booking.id,
        clientId: booking.client.id,
        clientEmail: booking.client.email,
        clientName: booking.client.firstName,
        className: session.classType.name,
        date,
        time,
        locationName: session.location.name,
        teacherName,
        studioName: session.studio.name,
      })
    }

    for (const waitlist of session.waitlists) {
      notifiableWaitlists.push({
        clientId: waitlist.client.id,
        clientEmail: waitlist.client.email,
        clientName: waitlist.client.firstName,
        className: session.classType.name,
        date,
        time,
        locationName: session.location.name,
        teacherName,
        studioName: session.studio.name,
      })
    }
  }

  let replacementCreditsGranted = 0
  let deletedEmptyClasses = 0
  let preservedCancelledClasses = 0

  await dbClient.$transaction(async (tx) => {
    for (const session of sessions) {
      const audit = [
        "Class cancelled by studio",
        args.actorUserId ? `actorUserId=${args.actorUserId}` : null,
        args.reason ? `reason=${args.reason}` : null,
      ]
        .filter(Boolean)
        .join("; ")

      for (const booking of session.bookings) {
        await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: "CANCELLED",
            cancelledAt: now,
            cancellationReason: audit,
            notes: appendAuditNote(booking.notes, audit, now),
          },
        })

        if (shouldGrantReplacementCredit(booking)) {
          await grantClientCredits(tx, {
            studio: session.studio,
            studioId: args.studioId,
            clientId: booking.clientId,
            locationId: session.location.id,
            amount: 1,
            ledger: {
              reason: "studio_class_cancellation_restore",
              source: "owner_class_cancellation",
              bookingId: booking.id,
              paymentId: booking.paymentId,
            },
            grant: {
              kind: ClientCreditGrantKind.REFUND,
              title: "Class cancelled credit",
              startsAt: now,
              expiresAt: null,
              metadata: {
                originalBookingId: booking.id,
                classSessionId: session.id,
              },
            },
          })
          replacementCreditsGranted += 1
        }
      }

      await tx.waitlist.updateMany({
        where: { classSessionId: session.id, status: { in: ["WAITING", "NOTIFIED"] } },
        data: {
          status: "CANCELLED",
          expiresAt: null,
        },
      })

      const canHardDeleteSession =
        session._count.bookings === 0 &&
        session._count.reviews === 0 &&
        session._count.automationJobs === 0 &&
        session._count.swapRequests === 0

      if (canHardDeleteSession) {
        await tx.waitlist.deleteMany({ where: { classSessionId: session.id } })
        await tx.classSession.delete({ where: { id: session.id } })
        deletedEmptyClasses += 1
      } else {
        await tx.classSession.update({
          where: { id: session.id },
          data: {
            capacity: 0,
            notes: appendAuditNote(session.notes, audit, now),
          },
        })
        preservedCancelledClasses += 1
      }
    }
  })

  await Promise.all(
    notifiableBookings.map(async (booking) => {
      const variables = {
        firstName: booking.clientName,
        lastName: "",
        className: booking.className,
        date: booking.date,
        time: booking.time,
        locationName: booking.locationName,
        teacherName: booking.teacherName,
        studioName: booking.studioName,
      }

      await sendSystemTemplateEmail({
        studioId: args.studioId,
        templateType: "CLASS_CANCELLED_BY_STUDIO",
        to: booking.clientEmail,
        variables,
      }).catch((error) => {
        console.error(`Failed to send class cancellation email to ${booking.clientEmail}:`, error)
      })

      await dbClient.message.create({
        data: {
          channel: "CHAT",
          direction: "OUTBOUND",
          status: "SENT",
          subject: "Class cancelled",
          body: `${booking.className} on ${booking.date} at ${booking.time} has been cancelled. A replacement class credit has been returned where applicable.`,
          fromAddress: `${booking.studioName} schedule`,
          toAddress: booking.clientEmail,
          fromName: booking.studioName,
          toName: booking.clientName,
          threadId: `s_${args.studioId}_c_${booking.clientId}`,
          sentAt: new Date(),
          studioId: args.studioId,
          clientId: booking.clientId,
        },
      }).catch((error) => {
        console.error(`Failed to create class cancellation inbox message for ${booking.clientEmail}:`, error)
      })
    })
  )

  await Promise.all(
    notifiableWaitlists.map((waitlist) =>
      sendSystemTemplateEmail({
        studioId: args.studioId,
        templateType: "CLASS_CANCELLED_BY_STUDIO",
        to: waitlist.clientEmail,
        variables: {
          firstName: waitlist.clientName,
          lastName: "",
          className: waitlist.className,
          date: waitlist.date,
          time: waitlist.time,
          locationName: waitlist.locationName,
          teacherName: waitlist.teacherName,
          studioName: waitlist.studioName,
        },
      }).catch((error) => {
        console.error(`Failed to send class cancellation email to waitlist ${waitlist.clientEmail}:`, error)
      })
    )
  )

  return {
    cancelledClasses: sessions.length,
    deletedEmptyClasses,
    preservedCancelledClasses,
    cancelledBookings: notifiableBookings.length,
    replacementCreditsGranted,
    notifiedClients: notifiableBookings.length,
    notifiedWaitlist: notifiableWaitlists.length,
    missingClassSessionIds,
    notifiableBookings,
    notifiableWaitlists,
  }
}
