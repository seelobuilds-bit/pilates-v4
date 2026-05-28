import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { triggerClientPackAutoRenew } from "@/lib/client-booking-plans"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { lockClassSession } from "@/lib/db-locks"
import {
  decrementClientCredit,
  findAutoRenewPackPlanForCreditBalance,
  getClientCreditBalance,
} from "@/lib/location-scoped-credits"

function formatStartTime(value: Date) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(value)
}

export async function POST(request: NextRequest) {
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

    if (decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Only clients can book classes" }, { status: 403 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studio.id },
      select: { id: true, subdomain: true, ownerId: true, name: true, locationScopedCreditsEnabled: true },
    })

    if (!studio || studio.subdomain !== auth.studio.subdomain) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const body = await request.json().catch(() => ({}))
    const classSessionId = String(body?.classSessionId || "").trim()

    if (!classSessionId) {
      return NextResponse.json({ error: "classSessionId is required" }, { status: 400 })
    }

    const clientId = decoded.clientId || decoded.sub

    const client = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: studio.id,
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        credits: true,
      },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const classSession = await db.classSession.findFirst({
      where: {
        id: classSessionId,
        studioId: studio.id,
      },
      include: {
        classType: {
          select: { id: true, name: true, price: true },
        },
        teacher: {
          select: {
            userId: true,
          },
        },
        _count: {
          select: {
            bookings: {
              where: {
                status: {
                  in: ["PENDING", "CONFIRMED", "COMPLETED"],
                },
              },
            },
          },
        },
      },
    })

    if (!classSession) {
      return NextResponse.json({ error: "Class session not found" }, { status: 404 })
    }

    if (classSession.startTime < new Date()) {
      return NextResponse.json({ error: "Cannot book a class in the past" }, { status: 400 })
    }

    const availableCredits = await getClientCreditBalance(db, {
      studio,
      studioId: studio.id,
      clientId: client.id,
      locationId: classSession.locationId,
    })
    const canUseCredit = availableCredits > 0

    if (classSession.classType.price > 0 && !canUseCredit) {
      return NextResponse.json(
        { error: "Paid classes must be booked on web checkout for now" },
        { status: 400 }
      )
    }

    if (classSession._count.bookings >= classSession.capacity) {
      return NextResponse.json({ error: "Class is full" }, { status: 409 })
    }

    const existingBooking = await db.booking.findUnique({
      where: {
        clientId_classSessionId: {
          clientId,
          classSessionId: classSession.id,
        },
      },
      select: {
        id: true,
        status: true,
      },
    })

    if (existingBooking) {
      if (existingBooking.status === "CANCELLED" || existingBooking.status === "NO_SHOW") {
        const reactivationData: {
          status: "CONFIRMED"
          cancelledAt: null
          cancellationReason: null
          paidAmount?: number
        } = {
          status: "CONFIRMED",
          cancelledAt: null,
          cancellationReason: null,
        }

        if (classSession.classType.price > 0 && canUseCredit) {
          reactivationData.paidAmount = classSession.classType.price
        }

        const reactivationDecision = await db.$transaction(async (tx) => {
          await lockClassSession(tx, classSession.id)

          const activeBookingCount = await tx.booking.count({
            where: {
              classSessionId: classSession.id,
              status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
            },
          })

          if (activeBookingCount >= classSession.capacity) {
            return { kind: "FULL" as const }
          }

          let autoRenewPackPlanId: string | null = null
          if (classSession.classType.price > 0) {
            const currentCredits = await getClientCreditBalance(tx, {
              studio,
              studioId: studio.id,
              clientId: client.id,
              locationId: classSession.locationId,
            })

            if (currentCredits <= 0) {
              return { kind: "NO_CREDIT" as const }
            }

            if (currentCredits === 1) {
              const autoRenewPack = await findAutoRenewPackPlanForCreditBalance(tx, {
                studio,
                studioId: studio.id,
                clientId: client.id,
                locationId: classSession.locationId,
              })
              autoRenewPackPlanId = autoRenewPack?.id || null
            }
          }

          const booking = await tx.booking.update({
            where: { id: existingBooking.id },
            data: reactivationData,
          })

          if (classSession.classType.price > 0) {
            const creditUpdate = await decrementClientCredit(tx, {
              studio,
              studioId: studio.id,
              clientId: client.id,
              locationId: classSession.locationId,
              ledger: {
                reason: "booking",
                source: "mobile_client_booking",
                bookingId: booking.id,
              },
            })

            if (!creditUpdate.ok) {
              return { kind: "NO_CREDIT" as const }
            }
          }

          return { kind: "BOOKED" as const, booking, autoRenewPackPlanId }
        })

        if (reactivationDecision.kind === "FULL") {
          return NextResponse.json({ error: "Class is full" }, { status: 409 })
        }

        if (reactivationDecision.kind === "NO_CREDIT") {
          return NextResponse.json(
            { error: "Paid classes must be booked on web checkout for now" },
            { status: 400 }
          )
        }

        const reactivated = reactivationDecision.booking

        try {
          const targetUserIds = Array.from(new Set([studio.ownerId, classSession.teacher.userId]))
          await sendMobilePushNotification({
            studioId: studio.id,
            userIds: targetUserIds,
            category: "BOOKINGS",
            title: "Booking reactivated",
            body: `${client.firstName} ${client.lastName} rebooked ${classSession.classType.name} (${formatStartTime(classSession.startTime)})`,
            data: {
              type: "mobile_booking_reactivated",
              bookingId: reactivated.id,
              classSessionId: classSession.id,
              clientId: client.id,
            },
          })
        } catch (pushError) {
          console.error("Mobile booking reactivated push failed:", pushError)
        }

        if (reactivationDecision.autoRenewPackPlanId) {
          const renewalResult = await triggerClientPackAutoRenew(reactivationDecision.autoRenewPackPlanId)
          if (!renewalResult.renewed) {
            console.error("Mobile class pack auto-renew did not complete:", renewalResult)
          }
        }

        void scheduleAutomationJobsForBookingCreated(reactivated.id).catch((automationError) => {
          console.error("Failed to schedule automation jobs for reactivated booking:", automationError)
        })

        return NextResponse.json({ success: true, bookingId: reactivated.id, status: reactivated.status })
      }

      return NextResponse.json({ error: "You are already booked in this class" }, { status: 409 })
    }

    const bookingDecision = await db.$transaction(async (tx) => {
      await lockClassSession(tx, classSession.id)

      const activeBookingCount = await tx.booking.count({
        where: {
          classSessionId: classSession.id,
          status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
        },
      })

      if (activeBookingCount >= classSession.capacity) {
        return { kind: "FULL" as const }
      }

      let autoRenewPackPlanId: string | null = null
      if (classSession.classType.price > 0) {
        const currentCredits = await getClientCreditBalance(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
          locationId: classSession.locationId,
        })

        if (currentCredits <= 0) {
          return { kind: "NO_CREDIT" as const }
        }

        if (currentCredits === 1) {
          const autoRenewPack = await findAutoRenewPackPlanForCreditBalance(tx, {
            studio,
            studioId: studio.id,
            clientId: client.id,
            locationId: classSession.locationId,
          })
          autoRenewPackPlanId = autoRenewPack?.id || null
        }
      }

      const booking = await tx.booking.create({
        data: {
          studioId: studio.id,
          clientId,
          classSessionId: classSession.id,
          status: "CONFIRMED",
          paidAmount: classSession.classType.price > 0 && canUseCredit ? classSession.classType.price : 0,
        },
        select: {
          id: true,
          status: true,
        },
      })

      if (classSession.classType.price > 0) {
        const creditUpdate = await decrementClientCredit(tx, {
          studio,
          studioId: studio.id,
          clientId,
          locationId: classSession.locationId,
          ledger: {
            reason: "booking",
            source: "mobile_client_booking",
            bookingId: booking.id,
          },
        })

        if (!creditUpdate.ok) {
          return { kind: "NO_CREDIT" as const }
        }
      }

      return { kind: "BOOKED" as const, booking, autoRenewPackPlanId }
    })

    if (bookingDecision.kind === "FULL") {
      return NextResponse.json({ error: "Class is full" }, { status: 409 })
    }

    if (bookingDecision.kind === "NO_CREDIT") {
      return NextResponse.json(
        { error: "Paid classes must be booked on web checkout for now" },
        { status: 400 }
      )
    }

    const booking = bookingDecision.booking

    void scheduleAutomationJobsForBookingCreated(booking.id).catch((automationError) => {
      console.error("Failed to schedule automation jobs for mobile booking:", automationError)
    })

    try {
      const targetUserIds = Array.from(new Set([studio.ownerId, classSession.teacher.userId]))
      await sendMobilePushNotification({
        studioId: studio.id,
        userIds: targetUserIds,
        category: "BOOKINGS",
        title: "New class booking",
        body: `${client.firstName} ${client.lastName} booked ${classSession.classType.name} (${formatStartTime(classSession.startTime)})`,
        data: {
          type: "mobile_booking_created",
          bookingId: booking.id,
          classSessionId: classSession.id,
          clientId: client.id,
        },
      })
    } catch (pushError) {
      console.error("Mobile booking push failed:", pushError)
    }

    if (bookingDecision.autoRenewPackPlanId) {
      const renewalResult = await triggerClientPackAutoRenew(bookingDecision.autoRenewPackPlanId)
      if (!renewalResult.renewed) {
        console.error("Mobile class pack auto-renew did not complete:", renewalResult)
      }
    }

    return NextResponse.json({
      success: true,
      bookingId: booking.id,
      status: booking.status,
      usedCredit: classSession.classType.price > 0 && canUseCredit,
    })
  } catch (error) {
    console.error("Mobile schedule book error:", error)
    return NextResponse.json({ error: "Failed to book class" }, { status: 500 })
  }
}
