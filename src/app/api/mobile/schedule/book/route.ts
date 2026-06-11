import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { triggerClientPackAutoRenew } from "@/lib/client-booking-plans"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { lockClassSession } from "@/lib/db-locks"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { requireCustomerCardOnFilePaymentMethod } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForConnectedAccount } from "@/lib/stripe-customers"
import { calculatePlatformFee, getStripe, isStripeConfigured } from "@/lib/stripe"
import { assertStripeAccountCanCharge, resolveStripeAccountFromStudio } from "@/lib/studio-stripe-accounts"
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

type MobilePaidBookingStudio = {
  id: string
  subdomain: string
  stripeAccountId: string | null
  stripeChargesEnabled: boolean
  stripePayoutsEnabled: boolean
  stripeOnboardingComplete: boolean
  stripeCurrency: string | null
  multiStripeAccountsAllowed: boolean | null
  multiStripeAccountsEnabled: boolean | null
  stripeAccounts: Array<{
    id: string
    label: string
    stripeAccountId: string
    currency: string
    locationId: string | null
    isDefault: boolean
    chargesEnabled: boolean
    payoutsEnabled: boolean
    onboardingComplete: boolean
    disabledAt: Date | null
    status: "PENDING" | "ACTIVE" | "RESTRICTED" | "DISABLED"
  }>
}

type MobilePaidBookingClient = {
  id: string
  email: string
  firstName: string
  lastName: string
  studioId: string
  stripeCustomerId: string | null
}

type MobilePaidBookingSession = {
  id: string
  startTime: Date
  capacity: number
  locationId: string
  classType: { id: string; name: string; price: number }
  location: { id: string; name: string }
}

async function createMobilePaymentSheet({
  studio,
  client,
  classSession,
  stripeCustomerId,
  paymentAccountId,
  amount,
  currency,
  platformFee,
}: {
  studio: MobilePaidBookingStudio
  client: MobilePaidBookingClient
  classSession: MobilePaidBookingSession
  stripeCustomerId: string
  paymentAccountId: string
  amount: number
  currency: string
  platformFee: number
}) {
  const stripe = getStripe()
  const ephemeralKey = await stripe.ephemeralKeys.create(
    { customer: stripeCustomerId },
    {
      apiVersion: "2025-12-15.clover",
      stripeAccount: paymentAccountId,
    }
  )
  const paymentIntent = await stripe.paymentIntents.create(
    {
      amount,
      currency,
      customer: stripeCustomerId,
      application_fee_amount: platformFee,
      automatic_payment_methods: {
        enabled: true,
      },
      setup_future_usage: "off_session",
      metadata: {
        clientId: client.id,
        studioId: studio.id,
        classSessionId: classSession.id,
        classTypeId: classSession.classType.id,
        locationId: classSession.locationId,
        source: "mobile_payment_sheet_booking",
      },
    },
    {
      stripeAccount: paymentAccountId,
    }
  )

  const payment = await db.payment.create({
    data: {
      amount,
      currency,
      status: "PENDING",
      stripePaymentIntentId: paymentIntent.id,
      stripeConnectedAccountId: paymentAccountId,
      description: `${classSession.classType.name} - mobile payment sheet`,
      studioId: studio.id,
      clientId: client.id,
      origin: "BOOKING",
      collectionMethod: "ONLINE",
      applicationFee: platformFee,
    },
  })

  return {
    kind: "PAYMENT_SHEET_REQUIRED" as const,
    paymentSheet: {
      paymentIntentClientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      customerId: stripeCustomerId,
      customerEphemeralKeySecret: ephemeralKey.secret,
      publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "",
      merchantDisplayName: studio.subdomain,
      connectedAccountId: paymentAccountId,
      amount,
      currency,
    },
  }
}

async function tryBookPaidClassWithSavedCard({
  request,
  studio,
  client,
  classSession,
}: {
  request: NextRequest
  studio: MobilePaidBookingStudio
  client: MobilePaidBookingClient
  classSession: MobilePaidBookingSession
}) {
  if (!isStripeConfigured()) {
    return { kind: "ERROR" as const, status: 500, message: "Stripe is not configured" }
  }

  const paymentAccount = resolveStripeAccountFromStudio(studio, {
    locationId: classSession.locationId,
    currency: studio.stripeCurrency,
  })

  try {
    assertStripeAccountCanCharge(paymentAccount)
  } catch (error) {
    return {
      kind: "ERROR" as const,
      status: 400,
      message: error instanceof Error ? error.message : "This studio has not set up payments for this location yet",
    }
  }

  const stripe = getStripe()
  const currency = normalizeCurrencyCode(paymentAccount.currency || studio.stripeCurrency)
  const amount = toMinorCurrencyAmount(classSession.classType.price, currency)
  const platformFee = calculatePlatformFee(amount)
  const stripeCustomerId = await ensureStripeCustomerForConnectedAccount({
    stripe,
    stripeAccountId: paymentAccount.accountId!,
    legacyStudioStripeAccountId: studio.stripeAccountId,
    client,
  })

  let paymentMethodId: string | null = null
  try {
    paymentMethodId = await requireCustomerCardOnFilePaymentMethod({
      stripe,
      stripeAccountId: paymentAccount.accountId!,
      customerId: stripeCustomerId,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ""
    if (!/No card on file/i.test(message)) {
      console.error("Failed to resolve mobile booking card on file:", error)
    }
  }

  if (!paymentMethodId) {
    return createMobilePaymentSheet({
      studio,
      client,
      classSession,
      stripeCustomerId,
      paymentAccountId: paymentAccount.accountId!,
      amount,
      currency,
      platformFee,
    })
  }

  const reservation = await db.$transaction(async (tx) => {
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

    const existingBooking = await tx.booking.findUnique({
      where: {
        clientId_classSessionId: {
          clientId: client.id,
          classSessionId: classSession.id,
        },
      },
      select: { id: true, status: true },
    })

    if (existingBooking && existingBooking.status !== "CANCELLED" && existingBooking.status !== "NO_SHOW") {
      return { kind: "DUPLICATE" as const }
    }

    const payment = await tx.payment.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        amount,
        currency,
        status: "PROCESSING",
        description: `${classSession.classType.name} - card on file`,
        origin: "BOOKING",
        collectionMethod: "CARD_ON_FILE",
        cardPresent: false,
        stripeConnectedAccountId: paymentAccount.accountId,
        applicationFee: platformFee,
      },
    })

    const booking = existingBooking
      ? await tx.booking.update({
          where: { id: existingBooking.id },
          data: {
            status: "PENDING",
            cancelledAt: null,
            cancellationReason: null,
            paymentId: payment.id,
            paidAmount: classSession.classType.price,
          },
          select: { id: true, status: true },
        })
      : await tx.booking.create({
          data: {
            studioId: studio.id,
            clientId: client.id,
            classSessionId: classSession.id,
            status: "PENDING",
            paidAmount: classSession.classType.price,
            paymentId: payment.id,
          },
          select: { id: true, status: true },
        })

    return { kind: "RESERVED" as const, booking, payment }
  })

  if (reservation.kind === "FULL") {
    return { kind: "ERROR" as const, status: 409, message: "Class is full" }
  }

  if (reservation.kind === "DUPLICATE") {
    return { kind: "ERROR" as const, status: 409, message: "You are already booked in this class" }
  }

  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount,
        currency,
        customer: stripeCustomerId,
        payment_method: paymentMethodId,
        description: `${classSession.classType.name} - ${client.firstName} ${client.lastName}`.trim(),
        confirm: true,
        off_session: true,
        application_fee_amount: platformFee,
        payment_method_types: ["card"],
        metadata: {
          paymentId: reservation.payment.id,
          bookingId: reservation.booking.id,
          studioId: studio.id,
          clientId: client.id,
          classSessionId: classSession.id,
          source: "mobile_card_on_file_booking",
        },
        expand: ["latest_charge"],
      },
      {
        stripeAccount: paymentAccount.accountId!,
      }
    )

    const latestCharge =
      typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null

    if (intent.status !== "succeeded") {
      await db.$transaction([
        db.payment.update({
          where: { id: reservation.payment.id },
          data: {
            status: "FAILED",
            stripePaymentIntentId: intent.id,
            stripeChargeId: latestCharge?.id || null,
            failureMessage: intent.last_payment_error?.message || `Payment status: ${intent.status}`,
          },
        }),
        db.booking.update({
          where: { id: reservation.booking.id },
          data: {
            status: "CANCELLED",
            cancelledAt: new Date(),
            cancellationReason: "Card on file payment was not completed",
          },
        }),
      ])

      return createMobilePaymentSheet({
        studio,
        client,
        classSession,
        stripeCustomerId,
        paymentAccountId: paymentAccount.accountId!,
        amount,
        currency,
        platformFee,
      })
    }

    const [payment, booking] = await db.$transaction([
      db.payment.update({
        where: { id: reservation.payment.id },
        data: {
          status: "SUCCEEDED",
          stripePaymentIntentId: intent.id,
          stripeChargeId: latestCharge?.id || null,
          stripeConnectedAccountId: paymentAccount.accountId,
          receiptUrl: latestCharge?.receipt_url || null,
          failureMessage: null,
        },
        select: { id: true },
      }),
      db.booking.update({
        where: { id: reservation.booking.id },
        data: {
          status: "CONFIRMED",
        },
        select: { id: true, status: true },
      }),
    ])

    return { kind: "BOOKED" as const, booking, paymentId: payment.id }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Saved card payment failed"
    await db.$transaction([
      db.payment.update({
        where: { id: reservation.payment.id },
        data: {
          status: "FAILED",
          failureMessage: message,
        },
      }),
      db.booking.update({
        where: { id: reservation.booking.id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: "Card on file payment failed",
        },
      }),
    ])

    return createMobilePaymentSheet({
      studio,
      client,
      classSession,
      stripeCustomerId,
      paymentAccountId: paymentAccount.accountId!,
      amount,
      currency,
      platformFee,
    })
  }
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
      select: {
        id: true,
        subdomain: true,
        ownerId: true,
        name: true,
        locationScopedCreditsEnabled: true,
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
        email: true,
        firstName: true,
        lastName: true,
        studioId: true,
        credits: true,
        stripeCustomerId: true,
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
        location: {
          select: { id: true, name: true },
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
            { error: "No class credits available. Please complete checkout to book this class." },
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

    if (classSession.classType.price > 0 && !canUseCredit) {
      const paidBooking = await tryBookPaidClassWithSavedCard({
        request,
        studio,
        client,
        classSession,
      })

      if (paidBooking.kind === "PAYMENT_SHEET_REQUIRED") {
        return NextResponse.json({
          success: false,
          requiresPaymentSheet: true,
          paymentSheet: paidBooking.paymentSheet,
          message: "Complete payment to book this class.",
        })
      }

      if (paidBooking.kind === "ERROR") {
        return NextResponse.json({ error: paidBooking.message }, { status: paidBooking.status })
      }

      const booking = paidBooking.booking

      void scheduleAutomationJobsForBookingCreated(booking.id).catch((automationError) => {
        console.error("Failed to schedule automation jobs for mobile paid booking:", automationError)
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
        console.error("Mobile paid booking push failed:", pushError)
      }

      return NextResponse.json({
        success: true,
        bookingId: booking.id,
        status: booking.status,
        chargedCardOnFile: true,
        paymentId: paidBooking.paymentId,
      })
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
        { error: "No class credits available. Please complete checkout to book this class." },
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
