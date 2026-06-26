import { randomUUID } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { lockClassSession } from "@/lib/db-locks"
import { getSession } from "@/lib/session"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { getStripe, isStripeConfigured } from "@/lib/stripe"
import { requireCustomerCardOnFilePaymentMethod } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForConnectedAccount } from "@/lib/stripe-customers"
import { assertStripeAccountCanCharge, resolveStripeAccountFromStudio } from "@/lib/studio-stripe-accounts"

type TeacherBookingMode = "existing_external" | "existing_card" | "guest" | "create_client"

function normalizeMode(value: unknown): TeacherBookingMode | null {
  if (
    value === "existing_external" ||
    value === "existing_card" ||
    value === "guest" ||
    value === "create_client"
  ) {
    return value
  }
  return null
}

function splitDisplayName(value: unknown) {
  const name = String(value || "").trim().replace(/\s+/g, " ")
  if (!name) return null
  const [firstName, ...rest] = name.split(" ")
  return {
    firstName,
    lastName: rest.join(" ") || "Guest",
    displayName: name,
  }
}

function normalizeEmail(value: unknown) {
  const email = String(value || "").trim().toLowerCase()
  return email.includes("@") ? email : ""
}

function normalizeAmount(value: unknown, fallback: number) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return parsed
}

function serializeBooking(booking: {
  id: string
  status: "CONFIRMED" | "COMPLETED" | "NO_SHOW" | "PENDING" | "CANCELLED"
  client: {
    id: string
    firstName: string
    lastName: string
    email: string | null
    phone: string | null
    healthIssues: string | null
    classNotes: string | null
  }
}) {
  return {
    id: booking.id,
    status: booking.status,
    client: booking.client,
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()
  const { classId } = await params

  if (!session?.user?.teacherId || !session.user.studioId || !session.user.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json().catch(() => ({}))
    const mode = normalizeMode(body?.mode)
    if (!mode) {
      return NextResponse.json({ error: "Unsupported booking mode" }, { status: 400 })
    }

    const classSession = await db.classSession.findFirst({
      where: {
        id: classId,
        teacherId: session.user.teacherId,
        studioId: session.user.studioId,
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
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }

    if (classSession.startTime < new Date()) {
      return NextResponse.json({ error: "Cannot add bookings to a past class" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { id: session.user.studioId },
      select: {
        id: true,
        stripeAccountId: true,
        stripeChargesEnabled: true,
        stripePayoutsEnabled: true,
        stripeOnboardingComplete: true,
        stripeCurrency: true,
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
        stripeAccounts: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            id: true,
            label: true,
            stripeAccountId: true,
            currency: true,
            locationId: true,
            isDefault: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
            status: true,
          },
        },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const paymentAccount = resolveStripeAccountFromStudio(studio, {
      locationId: classSession.locationId,
      currency: studio.stripeCurrency,
    })
    const amountMajor = normalizeAmount(body?.amount, classSession.classType.price || 0)
    const currency = normalizeCurrencyCode(paymentAccount.currency || studio.stripeCurrency || body?.currency || "usd")
    const existingClientId = typeof body?.clientId === "string" ? body.clientId.trim() : ""
    const clientName = splitDisplayName(body?.clientName || body?.guestName)
    const clientEmail = normalizeEmail(body?.clientEmail)
    let cardPaymentId: string | null = null
    let cardPaymentAccountId: string | null = null

    const decision = await db.$transaction(async (tx) => {
      await lockClassSession(tx, classSession.id)

      const activeBookings = await tx.booking.count({
        where: {
          classSessionId: classSession.id,
          status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
        },
      })
      if (activeBookings >= classSession.capacity) {
        return { kind: "FULL" as const }
      }

      let client:
        | {
            id: string
            email: string
            firstName: string
            lastName: string
            phone: string | null
            healthIssues: string | null
            classNotes: string | null
            studioId: string
            stripeCustomerId: string | null
          }
        | null = null

      if (mode === "existing_external" || mode === "existing_card") {
        if (!existingClientId) return { kind: "CLIENT_REQUIRED" as const }
        client = await tx.client.findFirst({
          where: {
            id: existingClientId,
            studioId: session.user.studioId!,
            isActive: true,
          },
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            phone: true,
            healthIssues: true,
            classNotes: true,
            studioId: true,
            stripeCustomerId: true,
          },
        })
        if (!client) return { kind: "CLIENT_NOT_FOUND" as const }

        const existingBooking = await tx.booking.findFirst({
          where: {
            clientId: client.id,
            classSessionId: classSession.id,
            status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
          },
          select: { id: true },
        })
        if (existingBooking) return { kind: "DUPLICATE" as const }
      }

      if (mode === "guest") {
        if (!clientName) return { kind: "NAME_REQUIRED" as const }
        const guestKey = randomUUID().replace(/-/g, "")
        client = await tx.client.create({
          data: {
            email: `guest+${classSession.id}-${guestKey}@guest.thecurrent.app`,
            firstName: clientName.firstName,
            lastName: clientName.lastName,
            studioId: session.user.studioId!,
            isGuest: true,
            isActive: true,
          },
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            phone: true,
            healthIssues: true,
            classNotes: true,
            studioId: true,
            stripeCustomerId: true,
          },
        })
      }

      if (mode === "create_client") {
        if (!clientName || !clientEmail) return { kind: "CLIENT_DETAILS_REQUIRED" as const }
        const existing = await tx.client.findUnique({
          where: {
            email_studioId: {
              email: clientEmail,
              studioId: session.user.studioId!,
            },
          },
          select: { id: true },
        })
        if (existing) return { kind: "CLIENT_EXISTS" as const }
        client = await tx.client.create({
          data: {
            email: clientEmail,
            firstName: clientName.firstName,
            lastName: clientName.lastName,
            phone: typeof body?.clientPhone === "string" ? body.clientPhone.trim() || null : null,
            studioId: session.user.studioId!,
            isGuest: false,
            isActive: true,
          },
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            phone: true,
            healthIssues: true,
            classNotes: true,
            studioId: true,
            stripeCustomerId: true,
          },
        })
      }

      if (!client) return { kind: "CLIENT_NOT_FOUND" as const }

      const paymentStatus = mode === "existing_card" ? "PROCESSING" : "SUCCEEDED"
      const collectionMethod = mode === "existing_card" ? "CARD_ON_FILE" : "EXTERNAL"
      const payment = await tx.payment.create({
        data: {
          studioId: session.user.studioId!,
          clientId: client.id,
          initiatedByUserId: session.user.id,
          amount: toMinorCurrencyAmount(amountMajor, currency),
          currency,
          status: paymentStatus,
          description:
            mode === "existing_card"
              ? `${classSession.classType.name} - card on file`
              : `${classSession.classType.name} - paid outside app`,
          origin: mode === "existing_card" ? "INSTRUCTOR_CHARGE" : "BOOKING",
          collectionMethod,
          cardPresent: false,
        },
      })

      const booking = await tx.booking.create({
        data: {
          studioId: session.user.studioId!,
          clientId: client.id,
          classSessionId: classSession.id,
          status: mode === "existing_card" ? "PENDING" : "CONFIRMED",
          paidAmount: amountMajor,
          paymentId: payment.id,
          attendeeName: mode === "guest" ? clientName?.displayName || null : null,
        },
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
              stripeCustomerId: true,
              studioId: true,
            },
          },
        },
      })

      if (mode === "existing_card") {
        cardPaymentId = payment.id
      }

      return { kind: "BOOKED" as const, booking, payment, client }
    })

    if (decision.kind === "FULL") {
      return NextResponse.json({ error: "Class is full" }, { status: 409 })
    }
    if (decision.kind === "CLIENT_REQUIRED") {
      return NextResponse.json({ error: "Select an existing client" }, { status: 400 })
    }
    if (decision.kind === "CLIENT_NOT_FOUND") {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }
    if (decision.kind === "NAME_REQUIRED") {
      return NextResponse.json({ error: "Enter the attendee name" }, { status: 400 })
    }
    if (decision.kind === "CLIENT_DETAILS_REQUIRED") {
      return NextResponse.json({ error: "Enter the client's name and email" }, { status: 400 })
    }
    if (decision.kind === "CLIENT_EXISTS") {
      return NextResponse.json({ error: "A client with that email already exists" }, { status: 409 })
    }
    if (decision.kind === "DUPLICATE") {
      return NextResponse.json({ error: "This client is already booked into the class" }, { status: 409 })
    }

    if (mode === "existing_card") {
      cardPaymentAccountId = paymentAccount.accountId

      try {
        assertStripeAccountCanCharge(paymentAccount)
        if (!isStripeConfigured()) {
          throw new Error("Stripe is not configured")
        }

        const stripe = getStripe()
        const customerId = await ensureStripeCustomerForConnectedAccount({
          stripe,
          stripeAccountId: paymentAccount.accountId!,
          legacyStudioStripeAccountId: studio.stripeAccountId,
          client: {
            id: decision.client.id,
            email: decision.client.email,
            firstName: decision.client.firstName,
            lastName: decision.client.lastName,
            studioId: decision.client.studioId,
            stripeCustomerId: decision.client.stripeCustomerId,
          },
        })
        const paymentMethodId = await requireCustomerCardOnFilePaymentMethod({
          stripe,
          stripeAccountId: paymentAccount.accountId!,
          customerId,
        })

        const intent = await stripe.paymentIntents.create(
          {
            amount: decision.payment.amount,
            currency: decision.payment.currency,
            customer: customerId,
            payment_method: paymentMethodId,
            description: `${classSession.classType.name} - ${decision.client.firstName} ${decision.client.lastName}`.trim(),
            confirm: true,
            off_session: true,
            payment_method_types: ["card"],
            metadata: {
              paymentId: decision.payment.id,
              bookingId: decision.booking.id,
              studioId: session.user.studioId,
              clientId: decision.client.id,
              classSessionId: classSession.id,
              source: "teacher_schedule_card_on_file",
            },
            expand: ["latest_charge"],
          },
          { stripeAccount: paymentAccount.accountId! }
        )

        const latestCharge =
          typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null

        if (intent.status !== "succeeded") {
          throw new Error(intent.last_payment_error?.message || `Payment status: ${intent.status}`)
        }

        await db.$transaction([
          db.payment.update({
            where: { id: decision.payment.id },
            data: {
              status: "SUCCEEDED",
              stripePaymentIntentId: intent.id,
              stripeConnectedAccountId: paymentAccount.accountId,
              stripeChargeId: latestCharge?.id || null,
              receiptUrl: latestCharge?.receipt_url || null,
              failureMessage: null,
            },
          }),
          db.booking.update({
            where: { id: decision.booking.id },
            data: { status: "CONFIRMED" },
          }),
        ])

        decision.booking.status = "CONFIRMED"
      } catch (error) {
        const message = error instanceof Error ? error.message : "Saved card payment failed"
        await db.$transaction([
          db.payment.update({
            where: { id: cardPaymentId || decision.payment.id },
            data: {
              status: "FAILED",
              failureMessage: message,
              stripeConnectedAccountId: cardPaymentAccountId,
            },
          }),
          db.booking.update({
            where: { id: decision.booking.id },
            data: {
              status: "CANCELLED",
              cancelledAt: new Date(),
              cancellationReason: "Teacher card-on-file payment failed",
            },
          }),
        ])
        return NextResponse.json({ error: message }, { status: 400 })
      }
    }

    void scheduleAutomationJobsForBookingCreated(decision.booking.id).catch((automationError) => {
      console.error("Failed to schedule teacher-created booking automations:", automationError)
    })

    const booking = await db.booking.findUnique({
      where: { id: decision.booking.id },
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
          },
        },
      },
    })

    return NextResponse.json({
      success: true,
      booking: booking ? serializeBooking(booking) : serializeBooking(decision.booking),
    })
  } catch (error) {
    console.error("Failed to add teacher booking:", error)
    return NextResponse.json({ error: "Failed to add booking" }, { status: 500 })
  }
}
