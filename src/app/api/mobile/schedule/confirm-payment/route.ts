import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { lockClassSession } from "@/lib/db-locks"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { getStripe } from "@/lib/stripe"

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
      return NextResponse.json({ error: "Only clients can confirm bookings" }, { status: 403 })
    }

    const body = await request.json().catch(() => ({}))
    const paymentIntentId = String(body?.paymentIntentId || "").trim()
    const paymentId = String(body?.paymentId || "").trim()

    if (!paymentIntentId || !paymentId) {
      return NextResponse.json({ error: "paymentIntentId and paymentId are required" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studio.id },
      select: {
        id: true,
        subdomain: true,
        ownerId: true,
        stripeAccountId: true,
      },
    })

    if (!studio || studio.subdomain !== auth.studio.subdomain) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const clientId = decoded.clientId || decoded.sub
    const payment = await db.payment.findFirst({
      where: {
        id: paymentId,
        studioId: studio.id,
        clientId,
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        stripePaymentIntentId: true,
        stripeConnectedAccountId: true,
      },
    })

    if (!payment) {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }

    if (payment.stripePaymentIntentId && payment.stripePaymentIntentId !== paymentIntentId) {
      return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
    }

    const connectedAccountId = payment.stripeConnectedAccountId || studio.stripeAccountId
    if (!connectedAccountId) {
      return NextResponse.json({ error: "Payment account not found" }, { status: 400 })
    }

    const stripe = getStripe()
    const paymentIntent = await stripe.paymentIntents.retrieve(
      paymentIntentId,
      { expand: ["latest_charge"] },
      { stripeAccount: connectedAccountId }
    )

    if (paymentIntent.status !== "succeeded") {
      return NextResponse.json(
        { error: "Payment not completed", status: paymentIntent.status },
        { status: 400 }
      )
    }

    const intentClassSessionId = paymentIntent.metadata?.classSessionId || ""
    const intentClientId = paymentIntent.metadata?.clientId || ""
    if (!intentClassSessionId || intentClientId !== clientId) {
      return NextResponse.json({ error: "Payment booking metadata is invalid" }, { status: 400 })
    }

    const decision = await db.$transaction(async (tx) => {
      await lockClassSession(tx, intentClassSessionId)

      const classSession = await tx.classSession.findFirst({
        where: {
          id: intentClassSessionId,
          studioId: studio.id,
        },
        include: {
          classType: true,
          location: true,
          teacher: {
            include: {
              user: true,
            },
          },
        },
      })

      if (!classSession) {
        return { kind: "NOT_FOUND" as const }
      }

      if (classSession.startTime < new Date()) {
        return { kind: "STARTED" as const }
      }

      const activeBookingCount = await tx.booking.count({
        where: {
          classSessionId: classSession.id,
          status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
        },
      })

      const existingBooking = await tx.booking.findUnique({
        where: {
          clientId_classSessionId: {
            clientId,
            classSessionId: classSession.id,
          },
        },
        select: { id: true, status: true, paymentId: true },
      })

      if (existingBooking && existingBooking.status !== "CANCELLED" && existingBooking.status !== "NO_SHOW") {
        if (existingBooking.paymentId === payment.id) {
          return { kind: "BOOKED" as const, booking: existingBooking, classSession }
        }
        return { kind: "DUPLICATE" as const }
      }

      if (activeBookingCount >= classSession.capacity) {
        return { kind: "FULL" as const }
      }

      const paidAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
      const booking = existingBooking
        ? await tx.booking.update({
            where: { id: existingBooking.id },
            data: {
              status: "CONFIRMED",
              cancelledAt: null,
              cancellationReason: null,
              paidAmount,
              paymentId: payment.id,
            },
            select: { id: true, status: true, paymentId: true },
          })
        : await tx.booking.create({
            data: {
              studioId: studio.id,
              clientId,
              classSessionId: classSession.id,
              status: "CONFIRMED",
              paidAmount,
              paymentId: payment.id,
            },
            select: { id: true, status: true, paymentId: true },
          })

      return { kind: "BOOKED" as const, booking, classSession }
    })

    if (decision.kind !== "BOOKED") {
      try {
        const refund = await stripe.refunds.create(
          { payment_intent: paymentIntentId },
          { stripeAccount: connectedAccountId }
        )

        await db.payment.update({
          where: { id: payment.id },
          data: {
            status: "REFUNDED",
            stripeRefundId: refund.id,
            refundedAmount: toMajorCurrencyAmount(refund.amount || paymentIntent.amount_received || 0, payment.currency),
            refundedAt: new Date(),
          },
        })
      } catch (refundError) {
        console.error("Mobile booking payment refund failed:", refundError)
      }

      if (decision.kind === "FULL") {
        return NextResponse.json({ error: "Class is full" }, { status: 409 })
      }
      if (decision.kind === "DUPLICATE") {
        return NextResponse.json({ error: "You are already booked in this class" }, { status: 409 })
      }
      if (decision.kind === "STARTED") {
        return NextResponse.json({ error: "Cannot book a class in the past" }, { status: 400 })
      }
      return NextResponse.json({ error: "Class session not found" }, { status: 404 })
    }

    const latestCharge =
      typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
        ? paymentIntent.latest_charge
        : null

    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "SUCCEEDED",
        stripePaymentIntentId: paymentIntent.id,
        stripeChargeId: latestCharge?.id || null,
        stripeConnectedAccountId: connectedAccountId,
        receiptUrl: latestCharge?.receipt_url || null,
        failureMessage: null,
      },
    })

    void scheduleAutomationJobsForBookingCreated(decision.booking.id).catch((automationError) => {
      console.error("Failed to schedule automation jobs for mobile payment booking:", automationError)
    })

    try {
      const targetUserIds = Array.from(new Set([studio.ownerId, decision.classSession.teacher.userId]))
      await sendMobilePushNotification({
        studioId: studio.id,
        userIds: targetUserIds,
        category: "BOOKINGS",
        title: "New class booking",
        body: `${decision.classSession.classType.name} booked (${formatStartTime(decision.classSession.startTime)})`,
        data: {
          type: "mobile_booking_created",
          bookingId: decision.booking.id,
          classSessionId: decision.classSession.id,
          clientId,
        },
      })
    } catch (pushError) {
      console.error("Mobile payment booking push failed:", pushError)
    }

    return NextResponse.json({
      success: true,
      bookingId: decision.booking.id,
      status: decision.booking.status,
      chargedCardOnFile: false,
      paymentId: payment.id,
    })
  } catch (error) {
    console.error("Mobile schedule payment confirmation error:", error)
    return NextResponse.json({ error: "Failed to confirm payment" }, { status: 500 })
  }
}
