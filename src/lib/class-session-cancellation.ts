import { ClientCreditGrantKind, Prisma, PrismaClient } from "@prisma/client"
import { classifyBookingFunding } from "@/lib/cancellation-policy"
import { lockClassSession } from "@/lib/db-locks"
import { PRISMA_TRANSACTION_OPTIONS } from "@/lib/db-runtime-config"
import { sendSystemTemplateEmail } from "@/lib/email"
import { grantExpiredCreditReplacement } from "@/lib/expired-credit-replacement"
import {
  grantClientCredits,
  isCreditPaymentSnapshotEligible,
  reverseClientCreditDebitForBooking,
} from "@/lib/location-scoped-credits"
import { formatDateInTimeZone, formatTimeInTimeZone, resolveClassSessionTimeZone } from "@/lib/timezone"
import { sendClassCancelledTexts } from "@/lib/texts/automatic"
import { releaseFreeClassPromotionForCancelledBooking } from "@/lib/promotions"

const ACTIVE_BOOKING_STATUSES = ["PENDING", "CONFIRMED"] as const
const CLASS_CANCELLATION_AUDIT_MARKER = "Class cancelled by studio"

function appendAuditNote(existingNotes: string | null | undefined, audit: string, now: Date) {
  return existingNotes ? `${existingNotes}\n[${now.toISOString()}] ${audit}` : `[${now.toISOString()}] ${audit}`
}

function shouldGrantReplacementCredit(booking: {
  paidAmount: number | null
  paymentId: string | null
}, eligiblePaymentIds: ReadonlySet<string>) {
  // A replacement credit must remain attached to the exact Payment so a later
  // cash refund can revoke it. Legacy paidAmount-only rows have no safe
  // processor/payment lineage and require an explicit manual adjustment.
  return Boolean(booking.paymentId && eligiblePaymentIds.has(booking.paymentId))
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
      creditsNotRestored: 0,
      notifiedClients: 0,
      notifiedWaitlist: 0,
      notifiableBookings: [],
      notifiableWaitlists: [],
    }
  }

  const now = new Date()
  const orderedClassSessionIds = [...uniqueClassSessionIds].sort()
  const cancellationResult = await dbClient.$transaction(async (tx) => {
    // Every booking flow takes the ClassSession lock before testing capacity.
    // Lock all requested sessions in a stable order, then lock their existing
    // Booking rows before touching grants. This prevents new bookings and avoids
    // a booking/grant lock-order deadlock with concurrent self cancellation.
    for (const classSessionId of orderedClassSessionIds) {
      await lockClassSession(tx, classSessionId)
    }
    await tx.$queryRaw(
      Prisma.sql`
        SELECT id
        FROM "Booking"
        WHERE "studioId" = ${args.studioId}
          AND "classSessionId" IN (${Prisma.join(orderedClassSessionIds)})
        ORDER BY id
        FOR UPDATE
      `
    )

    const queriedSessions = await tx.classSession.findMany({
      where: {
        id: { in: orderedClassSessionIds },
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
                OR: [
                  { delta: { lt: 0 } },
                  { reason: "membership_future_booking" },
                ],
              },
              select: { id: true, delta: true, reason: true },
            },
            refunds: {
              where: {
                source: "BOOKING_CANCELLATION",
                status: {
                  in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"],
                },
              },
              orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
              take: 1,
              select: { id: true, status: true },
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
    const sessionOrder = new Map(orderedClassSessionIds.map((id, index) => [id, index]))
    const sessions = queriedSessions.sort(
      (left, right) => (sessionOrder.get(left.id) ?? 0) - (sessionOrder.get(right.id) ?? 0)
    )
    const foundIds = new Set(sessions.map((session) => session.id))
    const missingClassSessionIds = uniqueClassSessionIds.filter((id) => !foundIds.has(id))
    const directPaymentIds = Array.from(
      new Set(
        sessions.flatMap((session) =>
          session.bookings
            .map((booking) => booking.paymentId)
            .filter((paymentId): paymentId is string => Boolean(paymentId))
        )
      )
    ).sort()
    // Keep class cancellation on the same global order as refund and credit
    // flows: ClassSession/Booking -> Payment -> Grant -> Client balance. The
    // eligibility read below is authoritative under these Payment locks.
    for (const paymentId of directPaymentIds) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
      )
    }
    const directPayments = directPaymentIds.length > 0
      ? await tx.payment.findMany({
          where: { id: { in: directPaymentIds }, studioId: args.studioId },
          select: {
            id: true,
            amount: true,
            currency: true,
            status: true,
            refunds: {
              select: { amountMinor: true, currency: true, status: true },
            },
          },
        })
      : []
    const eligibleDirectPaymentIds = new Set(
      directPayments
        .filter((payment) => isCreditPaymentSnapshotEligible(payment))
        .map((payment) => payment.id)
    )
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
    let replacementCreditsGranted = 0
    // Credits the studio should look at by hand, e.g. the purchase behind them was refunded.
    let creditsNotRestored = 0
    let deletedEmptyClasses = 0
    let preservedCancelledClasses = 0
    let cancelledClasses = 0

    for (const session of sessions) {
      const audit = [
        CLASS_CANCELLATION_AUDIT_MARKER,
        args.actorUserId ? `actorUserId=${args.actorUserId}` : null,
        args.reason ? `reason=${args.reason}` : null,
      ]
        .filter(Boolean)
        .join("; ")
      const alreadyCancelled = session.notes?.includes(CLASS_CANCELLATION_AUDIT_MARKER) === true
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
        const clientRefundClaim = booking.refunds[0]
        if (
          clientRefundClaim &&
          clientRefundClaim.status !== "SUCCEEDED"
        ) {
          throw new Error(
            "A client refund is currently being processed for this class. Please retry the class cancellation shortly."
          )
        }
        const cancelled = await tx.booking.updateMany({
          where: { id: booking.id, status: { in: [...ACTIVE_BOOKING_STATUSES] } },
          data: {
            status: "CANCELLED",
            cancelledAt: now,
            cancellationReason: audit,
            notes: appendAuditNote(booking.notes, audit, now),
          },
        })
        if (cancelled.count !== 1) continue
        // The studio cancelled the class, so a free-class voucher code always comes back.
        await releaseFreeClassPromotionForCancelledBooking(tx, {
          studioId: args.studioId,
          bookingId: booking.id,
          kind: "CLASS_CANCELLED",
          cancelledInTime: true,
        })

        const funding = classifyBookingFunding({
          paymentId: booking.paymentId,
          paidAmount: booking.paidAmount,
          creditLedger: booking.creditLedger,
        })

        if (funding.hasSpentCreditLedger) {
          const reversal = await reverseClientCreditDebitForBooking(tx, {
            studio: session.studio,
            studioId: args.studioId,
            clientId: booking.clientId,
            bookingId: booking.id,
            source: "owner_class_cancellation",
            metadata: {
              actorUserId: args.actorUserId || null,
              classSessionId: session.id,
              cancellation: "studio_class_cancellation",
            },
          })
          if (reversal.kind === "NO_DEBIT") {
            throw new Error("Unable to restore the credit used for a cancelled class booking")
          }
          if (reversal.kind === "REVERSED") {
            replacementCreditsGranted += 1
          } else if (
            reversal.kind === "NOT_RESTORED" &&
            reversal.reason === "GRANT_EXPIRED" &&
            !reversal.alreadyRecorded
          ) {
            // The pack or membership period ran out between booking and class day, so
            // the credit cannot go back where it came from. The client still gets a
            // usable credit, valid for a limited time.
            await grantExpiredCreditReplacement(tx, {
              studio: session.studio,
              studioId: args.studioId,
              clientId: booking.clientId,
              locationId: session.location.id,
              bookingId: booking.id,
              originalGrantId: reversal.grantId,
              source: "owner_class_cancellation",
              now,
            })
            replacementCreditsGranted += 1
          } else if (reversal.kind === "NOT_RESTORED") {
            creditsNotRestored += 1
          }
        } else if (
          !clientRefundClaim &&
          !funding.isUnsettledFutureCreditReservation &&
          shouldGrantReplacementCredit(booking, eligibleDirectPaymentIds)
        ) {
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
                originalPaymentId: booking.paymentId,
                classSessionId: session.id,
                paymentLinkedCompensation: true,
              },
            },
          })
          replacementCreditsGranted += 1
        }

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
        const cancelled = await tx.waitlist.updateMany({
          where: { id: waitlist.id, status: { in: ["WAITING", "NOTIFIED"] } },
          data: { status: "CANCELLED", expiresAt: null },
        })
        if (cancelled.count !== 1) continue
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
            notes: alreadyCancelled ? session.notes : appendAuditNote(session.notes, audit, now),
          },
        })
        if (!alreadyCancelled) preservedCancelledClasses += 1
      }
      if (!alreadyCancelled) cancelledClasses += 1
    }

    return {
      cancelledClasses,
      deletedEmptyClasses,
      preservedCancelledClasses,
      replacementCreditsGranted,
      creditsNotRestored,
      missingClassSessionIds,
      notifiableBookings,
      notifiableWaitlists,
    }
  }, PRISMA_TRANSACTION_OPTIONS)
  const {
    cancelledClasses,
    deletedEmptyClasses,
    preservedCancelledClasses,
    replacementCreditsGranted,
    creditsNotRestored,
    missingClassSessionIds,
    notifiableBookings,
    notifiableWaitlists,
  } = cancellationResult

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

  // Texts from the studio's own Twilio account, when CURRENT has cancelled-class texts on.
  await sendClassCancelledTexts(
    args.studioId,
    notifiableBookings.map((booking) => booking.bookingId)
  ).catch((error) => {
    console.error("Failed to send class cancellation texts:", error)
  })

  return {
    cancelledClasses,
    deletedEmptyClasses,
    preservedCancelledClasses,
    cancelledBookings: notifiableBookings.length,
    replacementCreditsGranted,
    creditsNotRestored,
    notifiedClients: notifiableBookings.length,
    notifiedWaitlist: notifiableWaitlists.length,
    missingClassSessionIds,
    notifiableBookings,
    notifiableWaitlists,
  }
}
