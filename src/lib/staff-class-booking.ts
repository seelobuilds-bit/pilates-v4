import { randomUUID } from "node:crypto"
import { Prisma, type BookingStatus } from "@prisma/client"
import { db } from "@/lib/db"
import {
  PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
  executeReservedPaymentRefund,
  reservePaymentRefundAttempt,
} from "@/lib/payment-refund-service"
import { lockClassSession } from "@/lib/db-locks"
import { scheduleAutomationJobsForBookingsCreated } from "@/lib/automation-jobs"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { decrementClientCredits } from "@/lib/location-scoped-credits"
import { OneClassADayError, oneClassADayStaffMessage } from "@/lib/one-class-a-day-credits"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { classPlacePriceForDisplay } from "@/lib/booking-flow-config"
import { requireCustomerCardOnFilePaymentMethodForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
  type StripeProcessor,
} from "@/lib/stripe-payment-processor"

export type StaffBookingMode =
  | "existing_external"
  | "existing_card"
  | "existing_credit"
  | "existing_comp"
  | "guest"
  | "create_client"

const OCCUPIED_BOOKING_STATUSES: BookingStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]

export function normalizeStaffBookingMode(value: unknown): StaffBookingMode | null {
  if (
    value === "existing_external" ||
    value === "existing_card" ||
    value === "existing_credit" ||
    value === "existing_comp" ||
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

function normalizeSeatQuantity(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 1
  return Math.min(20, Math.max(1, Math.trunc(parsed)))
}

export function serializeStaffBooking(booking: {
  id: string
  status: BookingStatus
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

type StaffBookingBody = Record<string, unknown>

type AddStaffClassBookingInput = {
  studioId: string
  actorUserId: string
  classSessionId: string
  body: StaffBookingBody
  allowedModes: StaffBookingMode[]
  allowedTeacherId?: string
  fixedClientId?: string
  source: "teacher_schedule" | "studio_schedule" | "studio_client_profile"
  /** Putting a refused move back into its own class: restores a place, so the one-class-a-day rule is skipped. */
  skipOneClassADay?: boolean
}

type StaffBookingResult =
  | { kind: "BOOKED"; booking: ReturnType<typeof serializeStaffBooking> }
  | {
      kind:
        | "UNSUPPORTED_MODE"
        | "CLASS_NOT_FOUND"
        | "PAST_CLASS"
        | "STUDIO_NOT_FOUND"
        | "FULL"
        | "CLIENT_REQUIRED"
        | "CLIENT_NOT_FOUND"
        | "NAME_REQUIRED"
        | "CLIENT_DETAILS_REQUIRED"
        | "CLIENT_EXISTS"
        | "DUPLICATE"
        | "NO_CREDITS"
        | "ONE_CLASS_A_DAY"
        | "PAYMENT_FAILED"
        | "CLASS_CANCELLED_DURING_PAYMENT"
        | "EVENT_NO_CREDITS"
      message?: string
    }

type StaffClient = {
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

export async function addStaffClassBooking(input: AddStaffClassBookingInput): Promise<StaffBookingResult> {
  const mode = normalizeStaffBookingMode(input.body.mode)
  if (!mode || !input.allowedModes.includes(mode)) {
    return { kind: "UNSUPPORTED_MODE", message: "Unsupported booking mode" }
  }

  const classSession = await db.classSession.findFirst({
    where: {
      id: input.classSessionId,
      studioId: input.studioId,
      ...(input.allowedTeacherId ? { teacherId: input.allowedTeacherId } : {}),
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

  if (!classSession) return { kind: "CLASS_NOT_FOUND", message: "Class not found" }
  if (classSession.startTime < new Date()) {
    return { kind: "PAST_CLASS", message: "Cannot add bookings to a past class" }
  }
  // Events take class credits only when their class type allows it ("Class credits can pay").
  const eventSettings = classEventSettingsFromConfig(classSession.classType.bookingFlowConfig)
  if (mode === "existing_credit" && eventSettings.isEvent && !eventSettings.creditsCanPay) {
    return { kind: "EVENT_NO_CREDITS" }
  }

  const studio = await db.studio.findUnique({
    where: { id: input.studioId },
    select: {
      id: true,
      subdomain: true,
      stripeAccountId: true,
      stripeChargesEnabled: true,
      backupStripeEnabled: true,
      stripePayoutsEnabled: true,
      stripeOnboardingComplete: true,
      stripeCurrency: true,
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      locationScopedCreditsEnabled: true,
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

  if (!studio) return { kind: "STUDIO_NOT_FOUND", message: "Studio not found" }

  const paymentRoute = resolveStripePaymentRoute(studio, {
    locationId: classSession.locationId,
    currency: studio.stripeCurrency,
  })
  const seatQuantity = normalizeSeatQuantity(input.body.quantity)
  // Staff's default amount is what a customer would pay: an event's own price, otherwise the class price.
  const amountMajor = normalizeAmount(
    input.body.amount,
    (classPlacePriceForDisplay({ classType: classSession.classType, location: classSession.location }) || 0) * seatQuantity
  )
  const requestedCurrency = typeof input.body.currency === "string" ? input.body.currency : null
  const currency = normalizeCurrencyCode(
    mode === "existing_card"
      ? paymentRoute.currency || studio.stripeCurrency || requestedCurrency || "usd"
      : requestedCurrency || paymentRoute.currency || studio.stripeCurrency || "usd"
  )
  const existingClientId =
    input.fixedClientId || (typeof input.body.clientId === "string" ? input.body.clientId.trim() : "")
  const clientName = splitDisplayName(input.body.clientName || input.body.guestName)
  const clientEmail = normalizeEmail(input.body.clientEmail)
  let cardPaymentId: string | null = null
  let cardPaymentAccountId: string | null = null
  let cardPaymentProcessor: StripeProcessor = paymentRoute.processor

  const decision = await db.$transaction(async (tx) => {
    await lockClassSession(tx, classSession.id)

    // The size is read again under the class lock, in case it was lowered after the page loaded.
    const [activeBookings, lockedSession] = await Promise.all([
      tx.booking.count({
        where: {
          classSessionId: classSession.id,
          status: { in: OCCUPIED_BOOKING_STATUSES },
        },
      }),
      tx.classSession.findUnique({ where: { id: classSession.id }, select: { capacity: true } }),
    ])
    if (!lockedSession || activeBookings + seatQuantity > lockedSession.capacity) {
      return { kind: "FULL" as const }
    }

    let client: StaffClient | null = null
    const needsExistingClient =
      mode === "existing_external" ||
      mode === "existing_card" ||
      mode === "existing_credit" ||
      mode === "existing_comp"

    if (needsExistingClient) {
      if (!existingClientId) return { kind: "CLIENT_REQUIRED" as const }
      client = await tx.client.findFirst({
        where: {
          id: existingClientId,
          studioId: input.studioId,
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
          status: { in: OCCUPIED_BOOKING_STATUSES },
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
          studioId: input.studioId,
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
            studioId: input.studioId,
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
          phone: typeof input.body.clientPhone === "string" ? input.body.clientPhone.trim() || null : null,
          studioId: input.studioId,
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

    const shouldCreatePayment = mode === "existing_external" || mode === "existing_card" || mode === "guest" || mode === "create_client"
    const payment = shouldCreatePayment
      ? await tx.payment.create({
          data: {
            studioId: input.studioId,
            clientId: client.id,
            initiatedByUserId: input.actorUserId,
            amount: toMinorCurrencyAmount(amountMajor, currency),
            currency,
            status: mode === "existing_card" ? "PROCESSING" : "SUCCEEDED",
            description:
              mode === "existing_card"
                ? `${classSession.classType.name} - card on file`
                : `${classSession.classType.name} - paid outside app`,
            origin: mode === "existing_card" ? "INSTRUCTOR_CHARGE" : "BOOKING",
            collectionMethod: mode === "existing_card" ? "CARD_ON_FILE" : "EXTERNAL",
            cardPresent: false,
            ...(mode === "existing_card"
              ? {
                  stripeConnectedAccountId: paymentRoute.accountScopeId,
                  stripeProcessor: paymentRoute.processor,
                }
              : {}),
          },
        })
      : null

    const bookingGroupId = seatQuantity > 1 ? `bg_${randomUUID().replace(/-/g, "")}` : null
    const unitPaidAmount =
      mode === "existing_comp"
        ? 0
        : mode === "existing_credit"
          ? classPlacePriceForDisplay({ classType: classSession.classType, location: classSession.location }) || 0
          : amountMajor / seatQuantity
    const bookings = []
    for (let seatIndex = 0; seatIndex < seatQuantity; seatIndex += 1) {
      const booking = await tx.booking.create({
        data: {
          studioId: input.studioId,
          clientId: client.id,
          classSessionId: classSession.id,
          status: mode === "existing_card" ? "PENDING" : "CONFIRMED",
          paidAmount: unitPaidAmount,
          paymentId: payment?.id || null,
          bookingGroupId,
          seatNumber: seatIndex + 1,
          attendeeName:
            mode === "guest"
              ? seatIndex === 0
                ? clientName?.displayName || null
                : `${clientName?.displayName || "Guest"} ${seatIndex + 1}`
              : seatIndex === 0
                ? null
                : `Guest ${seatIndex + 1}`,
          isPrimarySeat: seatIndex === 0,
          notes:
            mode === "existing_credit"
              ? "Booked by staff using client credit"
              : mode === "existing_comp"
                ? "Booked by staff without charge"
                : null,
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
      bookings.push(booking)
    }
    const booking = bookings[0]

    if (mode === "existing_credit") {
      const creditDebit = await decrementClientCredits(tx, {
        studio,
        studioId: input.studioId,
        clientId: client.id,
        locationId: classSession.locationId,
        debits: bookings.map((creditBooking) => ({
          ledger: {
            reason: "staff booking",
            source: input.source,
            bookingId: creditBooking.id,
          },
        })),
        enforceOneClassADay: !input.skipOneClassADay,
      })

      if (!creditDebit.ok) {
        // A one-class-a-day pass (an "unlimited for N days" offer) already pays for that day.
        if (creditDebit.oneClassADay) {
          throw new OneClassADayError(creditDebit.oneClassADay, oneClassADayStaffMessage(creditDebit.oneClassADay))
        }
        throw new Error("NO_CREDITS")
      }
    }

    if (mode === "existing_card" && payment) {
      cardPaymentId = payment.id
    }

    return { kind: "BOOKED" as const, booking, bookings, payment, client }
  }, {
    maxWait: 10000,
    timeout: 30000,
  }).catch((error) => {
    if (error instanceof Error && error.message === "NO_CREDITS") {
      return { kind: "NO_CREDITS" as const }
    }
    if (error instanceof OneClassADayError) {
      return { kind: "ONE_CLASS_A_DAY" as const, message: error.message }
    }
    throw error
  })

  if (decision.kind !== "BOOKED") {
    return decision
  }

  let cancelledDuringPaymentRefundId: string | null = null
  if (mode === "existing_card") {
    cardPaymentAccountId = paymentRoute.accountScopeId
    cardPaymentProcessor = paymentRoute.processor

    try {
      await verifyStripePaymentRouteCanCharge(paymentRoute)
      if (!decision.payment) {
        throw new Error("Payment was not created")
      }

      const runtime = getStripeRuntimeForRoute(paymentRoute)
      const customerId = await ensureStripeCustomerForRuntime({
        runtime,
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
      const paymentMethodId = await requireCustomerCardOnFilePaymentMethodForRuntime({
        runtime,
        customerId,
      })

      const intent = await runtime.stripe.paymentIntents.create(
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
            bookingIds: decision.bookings.map((booking) => booking.id).join(","),
            quantity: String(seatQuantity),
            studioId: input.studioId,
            clientId: decision.client.id,
            classSessionId: classSession.id,
            source: `${input.source}_card_on_file`,
            ...getStripeMetadata(paymentRoute.processor),
          },
          expand: ["latest_charge"],
        },
        getStripeRequestOptions(runtime, {
          idempotencyKey: `staff-class-booking:${decision.payment.id}`,
        })
      )

      const latestCharge =
        typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null

      if (intent.status !== "succeeded") {
        throw new Error(intent.last_payment_error?.message || `Payment status: ${intent.status}`)
      }

      const paidPayment = decision.payment
      const bookingIds = decision.bookings.map((booking) => booking.id)
      // Same lock order as class cancellation (ClassSession, then Payment), so a class
      // cancelled while the card was charged is seen here, never half-way.
      const confirmation = await db.$transaction(async (tx) => {
        await lockClassSession(tx, classSession.id)
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paidPayment.id} FOR UPDATE`)
        await tx.payment.update({
          where: { id: paidPayment.id },
          data: {
            status: "SUCCEEDED",
            stripePaymentIntentId: intent.id,
            stripeConnectedAccountId: paymentRoute.accountScopeId,
            stripeProcessor: paymentRoute.processor,
            stripeChargeId: latestCharge?.id || null,
            receiptUrl: latestCharge?.receipt_url || null,
            failureMessage: null,
          },
        })
        // Only places still held for this payment are confirmed; a place cancelled in the
        // meantime (for example the class was cancelled) must not come back.
        const confirmed = await tx.booking.updateMany({
          where: { id: { in: bookingIds }, status: "PENDING" },
          data: { status: "CONFIRMED" },
        })
        if (confirmed.count === bookingIds.length) return { kind: "CONFIRMED" as const }

        // The place went while the card was charged: no booking, and the money goes back.
        await tx.booking.updateMany({
          where: { id: { in: bookingIds }, status: { in: ["PENDING", "CONFIRMED"] } },
          data: {
            status: "CANCELLED",
            cancelledAt: new Date(),
            cancellationReason: "Class cancelled while the card payment was being taken",
          },
        })
        const rollback = await reservePaymentRefundAttempt(tx, {
          paymentId: paidPayment.id,
          amountMinor: paidPayment.amount,
          operationKey: `staff-booking-confirm:${paidPayment.id}:rollback:v1`,
          source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
          reason: "CANCELLED_DURING_CARD_CONFIRMATION",
        })
        return { kind: "ROLLBACK_RESERVED" as const, refundAttemptId: rollback.attempt.id }
      }, {
        maxWait: 10000,
        timeout: 30000,
      })
      if (confirmation.kind === "ROLLBACK_RESERVED") {
        cancelledDuringPaymentRefundId = confirmation.refundAttemptId
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Saved card payment failed"
      await db.$transaction([
        db.payment.update({
          where: { id: cardPaymentId || decision.payment!.id },
          data: {
            status: "FAILED",
            failureMessage: message,
            stripeConnectedAccountId: cardPaymentAccountId,
            stripeProcessor: cardPaymentProcessor,
          },
        }),
        db.booking.updateMany({
          where: { id: { in: decision.bookings.map((booking) => booking.id) } },
          data: {
            status: "CANCELLED",
            cancelledAt: new Date(),
            cancellationReason: "Staff card-on-file payment failed",
          },
        }),
      ])
      return { kind: "PAYMENT_FAILED", message }
    }
  }

  if (cancelledDuringPaymentRefundId) {
    try {
      const rollback = await executeReservedPaymentRefund(cancelledDuringPaymentRefundId)
      const refundPending =
        rollback.attempt.status === "REQUESTING" ||
        rollback.attempt.status === "PENDING" ||
        rollback.attempt.status === "REQUIRES_ACTION"
      return {
        kind: "CLASS_CANCELLED_DURING_PAYMENT",
        message: refundPending
          ? "The class was cancelled while the card was being charged. No booking was made and the charge is being refunded."
          : "The class was cancelled while the card was being charged. No booking was made and the charge was refunded.",
      }
    } catch (refundError) {
      console.error("Staff card booking was cancelled after payment; the refund is still pending:", refundError)
      return {
        kind: "CLASS_CANCELLED_DURING_PAYMENT",
        message:
          "The class was cancelled while the card was being charged. No booking was made. The refund is still being processed; check Payments shortly.",
      }
    }
  }

  void scheduleAutomationJobsForBookingsCreated(
    decision.bookings.map((booking) => booking.id)
  ).catch((automationError) => {
    console.error("Failed to schedule staff-created booking automations:", automationError)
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

  return {
    kind: "BOOKED",
    booking: booking ? serializeStaffBooking(booking) : serializeStaffBooking(decision.booking),
  }
}

export function staffBookingErrorResponse(result: Exclude<StaffBookingResult, { kind: "BOOKED" }>) {
  const fallback = result.message || "Failed to add booking"
  const statusByKind: Partial<Record<typeof result.kind, number>> = {
    UNSUPPORTED_MODE: 400,
    CLASS_NOT_FOUND: 404,
    PAST_CLASS: 400,
    STUDIO_NOT_FOUND: 404,
    FULL: 409,
    CLIENT_REQUIRED: 400,
    CLIENT_NOT_FOUND: 404,
    NAME_REQUIRED: 400,
    CLIENT_DETAILS_REQUIRED: 400,
    CLIENT_EXISTS: 409,
    DUPLICATE: 409,
    NO_CREDITS: 400,
    ONE_CLASS_A_DAY: 400,
    EVENT_NO_CREDITS: 400,
    PAYMENT_FAILED: 400,
    CLASS_CANCELLED_DURING_PAYMENT: 409,
  }
  const defaultMessages: Partial<Record<typeof result.kind, string>> = {
    UNSUPPORTED_MODE: "Unsupported booking mode",
    CLASS_NOT_FOUND: "Class not found",
    PAST_CLASS: "Cannot add bookings to a past class",
    STUDIO_NOT_FOUND: "Studio not found",
    FULL: "Class is full",
    CLIENT_REQUIRED: "Select an existing client",
    CLIENT_NOT_FOUND: "Client not found",
    NAME_REQUIRED: "Enter the attendee name",
    CLIENT_DETAILS_REQUIRED: "Enter the client's name and email",
    CLIENT_EXISTS: "A client with that email already exists",
    DUPLICATE: "This client is already booked into the class",
    NO_CREDITS: "No class credits available for this location",
    EVENT_NO_CREDITS:
      "Class credits can't pay for this event. Charge the event price, or tick \"Class credits can pay for this event\" on its class type.",
    PAYMENT_FAILED: fallback,
    CLASS_CANCELLED_DURING_PAYMENT: fallback,
  }

  return {
    error: defaultMessages[result.kind] || fallback,
    status: statusByKind[result.kind] || 500,
  }
}
