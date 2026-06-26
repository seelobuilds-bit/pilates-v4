import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { buildScheduleClientAlertCounts } from "@/lib/schedule-alerts"
import { sendSystemTemplateEmail } from "@/lib/email"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { getStripe } from "@/lib/stripe"
import { formatDateInTimeZone, formatTimeInTimeZone, resolveClassSessionTimeZone, resolveLocationTimeZone } from "@/lib/timezone"
import type { BookingStatus } from "@prisma/client"

const OCCUPIED_BOOKING_STATUSES: BookingStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()
  const { classId } = await params

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId

  const classSession = await db.classSession.findFirst({
    where: {
      id: classId,
      studioId
    },
    include: {
      classType: true,
      teacher: {
        include: {
          user: {
            select: { firstName: true, lastName: true }
          }
        }
      },
      location: true,
      bookings: {
        where: { status: { in: OCCUPIED_BOOKING_STATUSES } },
        include: {
          client: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
              healthIssues: true,
              classNotes: true,
            }
          }
        }
      },
      _count: {
        select: {
          bookings: {
            where: { status: { in: OCCUPIED_BOOKING_STATUSES } },
          },
        },
      }
    }
  })

  if (!classSession) {
    return NextResponse.json({ error: "Class not found" }, { status: 404 })
  }

  return NextResponse.json({
    ...classSession,
    ...buildScheduleClientAlertCounts(classSession.bookings),
  })
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()
  const { classId } = await params

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId

  try {
    const body = await request.json()
    const { startTime, endTime, capacity, teacherId, locationId, timeZone } = body

    // Verify the class belongs to this studio
    const existingClass = await db.classSession.findFirst({
      where: {
        id: classId,
        studioId
      },
      include: {
        location: {
          select: { timezone: true },
        },
        _count: {
          select: {
            bookings: {
              where: { status: { in: OCCUPIED_BOOKING_STATUSES } },
            },
          },
        }
      }
    })

    if (!existingClass) {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }

    // Ensure capacity isn't reduced below current bookings
    if (capacity < existingClass._count.bookings) {
      return NextResponse.json({ 
        error: `Cannot reduce capacity below current bookings (${existingClass._count.bookings})` 
      }, { status: 400 })
    }

    const nextLocation = locationId
      ? await db.location.findFirst({
          where: { id: locationId, studioId },
          select: { timezone: true },
        })
      : null
    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: { timezone: true, country: true },
    })

    const nextTimeZone = resolveLocationTimeZone({
      locationTimeZone: nextLocation?.timezone ?? existingClass.location?.timezone,
      studioTimeZone: typeof timeZone === "string" ? timeZone : studio?.timezone,
      country: studio?.country,
    })

    const updated = await db.classSession.update({
      where: { id: classId },
      data: {
        startTime: startTime ? new Date(startTime) : undefined,
        endTime: endTime ? new Date(endTime) : undefined,
        capacity,
        teacherId,
        locationId,
        timezone: nextTimeZone,
      },
      include: {
        classType: true,
        teacher: {
          include: {
            user: {
              select: { firstName: true, lastName: true }
            }
          }
        },
        location: true
      }
    })

    return NextResponse.json(updated)
  } catch (error) {
    console.error("Failed to update class session:", error)
    return NextResponse.json({ error: "Failed to update class session" }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()
  const { classId } = await params

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId

  try {
    // Get the class with all details needed for notifications
    const existingClass = await db.classSession.findFirst({
      where: {
        id: classId,
        studioId
      },
      include: {
        studio: { select: { name: true, stripeAccountId: true, timezone: true, country: true } },
        classType: { select: { name: true } },
        teacher: { include: { user: { select: { firstName: true, lastName: true } } } },
        location: { select: { name: true, timezone: true } },
        bookings: {
          where: { status: { in: ["CONFIRMED", "PENDING"] } },
          include: {
            client: { select: { email: true, firstName: true } }
          }
        },
        waitlists: {
          where: { status: "WAITING" },
          include: {
            client: { select: { email: true, firstName: true } }
          }
        }
      }
    })

    if (!existingClass) {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }

    // Refund any paid bookings before cancelling/deleting.
    // If refunds fail, we abort (no emails, no deletion) so we don't break financial integrity.
    const paidBookings = await db.booking.findMany({
      where: {
        classSessionId: classId,
        paymentId: { not: null },
        status: { in: ["CONFIRMED", "PENDING"] },
      },
      include: {
        payment: true,
      },
    })

    const failures: Array<{ bookingId: string; paymentId: string; reason: string }> = []
    const stripe = paidBookings.length > 0 ? getStripe() : null

    for (const booking of paidBookings) {
      const payment = booking.payment
      if (!payment) continue
      if (payment.status === "REFUNDED" || payment.status === "PARTIALLY_REFUNDED") continue
      if (!payment.stripePaymentIntentId) continue
      const connectedAccountId = payment.stripeConnectedAccountId || existingClass.studio.stripeAccountId
      if (!connectedAccountId) {
        failures.push({ bookingId: booking.id, paymentId: payment.id, reason: "Missing connected Stripe account" })
        continue
      }

      try {
        const refund = await stripe!.refunds.create(
          { payment_intent: payment.stripePaymentIntentId },
          { stripeAccount: connectedAccountId }
        )

        await db.payment.update({
          where: { id: payment.id },
          data: {
            status: "REFUNDED",
            stripeRefundId: refund.id,
            stripeConnectedAccountId: connectedAccountId,
            refundedAmount: toMajorCurrencyAmount(refund.amount || 0, payment.currency),
            refundedAt: new Date(),
          },
        })
      } catch (e) {
        const reason = e instanceof Error ? e.message : "Unknown refund error"
        failures.push({ bookingId: booking.id, paymentId: payment.id, reason })
      }
    }

    if (failures.length > 0) {
      console.error("[CLASS CANCEL] Refund failures:", failures)
      return NextResponse.json(
        {
          error:
            "Failed to refund one or more clients. Class was not cancelled. Please retry or refund manually.",
          failures,
        },
        { status: 500 }
      )
    }

    const classTimeZone = resolveClassSessionTimeZone({
      classSessionTimeZone: existingClass.timezone,
      locationTimeZone: existingClass.location.timezone,
      studioTimeZone: existingClass.studio.timezone,
      country: existingClass.studio.country,
    })
    const dateStr = formatDateInTimeZone(existingClass.startTime, classTimeZone, {
      weekday: 'long',
      month: 'long',
      day: 'numeric'
    })
    const timeStr = formatTimeInTimeZone(existingClass.startTime, classTimeZone, {
      hour12: true,
    })
    const teacherName = `${existingClass.teacher.user.firstName} ${existingClass.teacher.user.lastName}`

    // Send cancellation emails to all affected clients (don't block the response)
    const emailPromises = existingClass.bookings.map(booking => 
      sendSystemTemplateEmail({
        studioId,
        templateType: "CLASS_CANCELLED_BY_STUDIO",
        to: booking.client.email,
        variables: {
          firstName: booking.client.firstName,
          lastName: "",
          className: existingClass.classType.name,
          date: dateStr,
          time: timeStr,
          locationName: existingClass.location.name,
          teacherName,
          studioName: existingClass.studio.name
        }
      }).catch(err => console.error(`Failed to send cancellation email to ${booking.client.email}:`, err))
    )

    // Also notify people on waitlist
    const waitlistPromises = existingClass.waitlists.map(waitlist =>
      sendSystemTemplateEmail({
        studioId,
        templateType: "CLASS_CANCELLED_BY_STUDIO",
        to: waitlist.client.email,
        variables: {
          firstName: waitlist.client.firstName,
          lastName: "",
          className: existingClass.classType.name,
          date: dateStr,
          time: timeStr,
          locationName: existingClass.location.name,
          teacherName,
          studioName: existingClass.studio.name
        }
      }).catch(err => console.error(`Failed to send cancellation email to waitlist ${waitlist.client.email}:`, err))
    )

    // Fire off all emails in parallel (don't block the response)
    Promise.all([...emailPromises, ...waitlistPromises])
      .then(() => console.log(`[CLASS CANCEL] Sent ${emailPromises.length + waitlistPromises.length} cancellation emails`))
      .catch(err => console.error("[CLASS CANCEL] Some emails failed:", err))

    // Use a transaction to ensure all operations succeed together
    await db.$transaction(async (tx) => {
      // Delete waitlist entries first
      await tx.waitlist.deleteMany({
        where: { classSessionId: classId }
      })

      // Delete bookings (we've already sent cancellation emails)
      // We delete instead of update to avoid foreign key issues
      await tx.booking.deleteMany({
        where: { classSessionId: classId }
      })

      // Delete the class session
      await tx.classSession.delete({
        where: { id: classId }
      })
    })

    return NextResponse.json({ 
      success: true,
      notifiedClients: existingClass.bookings.length,
      notifiedWaitlist: existingClass.waitlists.length
    })
  } catch (error) {
    console.error("Failed to delete class session:", error)
    return NextResponse.json({ error: "Failed to delete class session" }, { status: 500 })
  }
}
