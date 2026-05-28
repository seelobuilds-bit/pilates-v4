import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getStripe, calculatePlatformFee } from "@/lib/stripe"
import { normalizeSocialTrackingCode } from "@/lib/social-tracking"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { ensureStripeCustomerForConnectedAccount } from "@/lib/stripe-customers"
import { assertStripeAccountCanCharge, resolveStripeAccountFromStudio } from "@/lib/studio-stripe-accounts"
import {
  resolveSubscriptionInvoicePaymentIntent,
  subscriptionLatestInvoiceId,
} from "@/lib/stripe-subscription-invoice"
import { lockClassSession } from "@/lib/db-locks"
import {
  expireWaitlistHolds,
  getClassAvailabilityWithWaitlist,
  getValidWaitlistClaim,
} from "@/lib/waitlist"
import {
  type BookingFlowMode,
  calculateBookingFlowPrice,
  isBookingTypeAllowed,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import Stripe from "stripe"

function normalizeRequestedBookingType(value: unknown, fallback: BookingFlowMode): BookingFlowMode {
  if (value === "single" || value === "recurring" || value === "pack") {
    return value
  }
  return fallback
}

function normalizeRequestedPackSize(value: unknown, allowedPackSizes: number[]) {
  const parsed = Number(value)
  return allowedPackSizes.includes(parsed) ? parsed : allowedPackSizes[0] || 1
}

// POST - Create payment setup for booking flow.
// - single/pack: PaymentIntent
// - recurring: Stripe Subscription (weekly) + first invoice PaymentIntent
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const {
      classSessionId,
      clientEmail,
      clientFirstName,
      clientLastName,
      trackingCode,
      bookingType: rawBookingType,
      offerId: rawOfferId,
      packSize: rawPackSize,
      autoRenew: rawAutoRenew,
      waitlistClaimId,
    } = body

    if (
      typeof classSessionId !== "string" ||
      !classSessionId.trim() ||
      typeof clientEmail !== "string" ||
      !clientEmail.trim() ||
      typeof clientFirstName !== "string" ||
      !clientFirstName.trim() ||
      typeof clientLastName !== "string" ||
      !clientLastName.trim()
    ) {
      return NextResponse.json(
        { error: "Class, first name, last name, and email are required" },
        { status: 400 }
      )
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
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
        appConfig: {
          select: {
            bookingFlowConfig: true,
          },
        },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const classSession = await db.classSession.findFirst({
      where: { id: classSessionId, studioId: studio.id },
      include: {
        classType: true,
        teacher: { include: { user: true } },
        location: true,
      },
    })

    if (!classSession) {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }

    const paymentAccount = resolveStripeAccountFromStudio(studio, {
      locationId: classSession.location.id,
      currency: studio.stripeCurrency,
    })
    try {
      assertStripeAccountCanCharge(paymentAccount)
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "This studio has not set up payments yet" },
        { status: 400 }
      )
    }

    const bookingFlow = resolveClassBookingFlowForLocation({
      studioConfig: studio.appConfig?.bookingFlowConfig,
      classOverride: classSession.classType.bookingFlowConfig,
      locationId: classSession.location.id,
      locationName: classSession.location.name,
    })
    const bookingType = normalizeRequestedBookingType(rawBookingType, bookingFlow.defaultMode)
    if (!isBookingTypeAllowed(bookingFlow, bookingType)) {
      return NextResponse.json({ error: "This class does not allow that booking option" }, { status: 400 })
    }
    const bookingOffer = resolveBookingFlowOffer(
      bookingFlow,
      bookingType,
      typeof rawOfferId === "string" ? rawOfferId : null
    )
    if (!bookingOffer) {
      return NextResponse.json({ error: "This class does not have a matching booking offer" }, { status: 400 })
    }
    const packSize =
      bookingType === "pack" && "packSize" in bookingOffer
        ? bookingOffer.packSize
        : normalizeRequestedPackSize(rawPackSize, bookingFlow.packSizes)
    const autoRenew =
      bookingType === "pack" && "autoRenewEnabled" in bookingOffer
        ? bookingOffer.autoRenewEnabled && rawAutoRenew === true
        : bookingType === "pack"
          ? bookingFlow.autoRenewPackEnabled && rawAutoRenew === true
          : false

    if (new Date(classSession.startTime) < new Date()) {
      return NextResponse.json({ error: "This class has already started" }, { status: 400 })
    }

    const activeBookingsCount = await db.booking.count({
      where: {
        classSessionId: classSession.id,
        status: { in: ["CONFIRMED", "PENDING"] },
      },
    })

    if (activeBookingsCount >= classSession.capacity) {
      return NextResponse.json({ error: "Class is full" }, { status: 400 })
    }

    let client = await db.client.findFirst({
      where: {
        email: clientEmail,
        studioId: studio.id,
      },
    })

    if (!client && waitlistClaimId) {
      return NextResponse.json(
        { error: "Please sign in again to claim your waitlist spot" },
        { status: 400 }
      )
    }

    if (!client) {
      client = await db.client.create({
        data: {
          email: clientEmail,
          firstName: clientFirstName,
          lastName: clientLastName,
          studioId: studio.id,
        },
      })
    }

    const existingBooking = await db.booking.findFirst({
      where: {
        clientId: client.id,
        classSessionId: classSession.id,
        status: { in: ["CONFIRMED", "PENDING"] },
      },
      select: { id: true },
    })

    if (existingBooking) {
      return NextResponse.json({ error: "You have already booked this class" }, { status: 400 })
    }

    const validWaitlistClaimId = await db.$transaction(async (tx) => {
      await lockClassSession(tx, classSession.id)
      await expireWaitlistHolds(tx, classSession.id)

      const validWaitlistClaim = waitlistClaimId
        ? await getValidWaitlistClaim(tx, {
            waitlistId: String(waitlistClaimId),
            clientId: client.id,
            studioId: studio.id,
            classSessionId: classSession.id,
          })
        : null

      if (waitlistClaimId && !validWaitlistClaim) {
        throw new Error("Waitlist claim is no longer available")
      }

      const availability = await getClassAvailabilityWithWaitlist(tx, classSession.id, {
        ignoreWaitlistId: validWaitlistClaim?.id || null,
      })

      if (!availability || availability.isFull) {
        throw new Error("Class is full")
      }

      return validWaitlistClaim?.id || null
    })

    const stripe = getStripe()
    const stripeCustomerId = await ensureStripeCustomerForConnectedAccount({
      stripe,
      stripeAccountId: paymentAccount.accountId!,
      legacyStudioStripeAccountId: studio.stripeAccountId,
      client: {
        id: client.id,
        email: client.email,
        firstName: client.firstName,
        lastName: client.lastName,
        studioId: studio.id,
        stripeCustomerId: client.stripeCustomerId,
      },
    })

    const normalizedTrackingCode = normalizeSocialTrackingCode(trackingCode)
    let attributedTrackingCode: string | null = null
    if (normalizedTrackingCode) {
      const trackingLink = await db.socialMediaTrackingLink.findFirst({
        where: {
          code: normalizedTrackingCode,
          studioId: studio.id,
        },
        select: { id: true },
      })
      if (trackingLink) {
        attributedTrackingCode = normalizedTrackingCode
      }
    }

    const currency = normalizeCurrencyCode(paymentAccount.currency || studio.stripeCurrency)
    const unitClassPriceMinor = toMinorCurrencyAmount(classSession.classType.price, currency)

    if (bookingType === "recurring") {
      const recurringAmountMinor = toMinorCurrencyAmount(
        calculateBookingFlowPrice({
          basePrice: classSession.classType.price,
          bookingType,
          flow: bookingFlow,
          offerId: bookingOffer.id,
        }),
        currency
      )

      const existingSubscriptions = await stripe.subscriptions.list(
        {
          customer: stripeCustomerId,
          status: "all",
          limit: 100,
        },
        {
          stripeAccount: paymentAccount.accountId!,
        }
      )

      const hasMatchingActiveWeeklySubscription = existingSubscriptions.data.some((subscription) => {
        if (
          !["active", "trialing", "past_due", "unpaid", "incomplete"].includes(subscription.status)
        ) {
          return false
        }
        return (
          (subscription.metadata?.type === "weekly_class_booking" ||
            subscription.metadata?.type === "class_booking_subscription") &&
          subscription.metadata?.classSessionId === classSession.id
        )
      })

      if (hasMatchingActiveWeeklySubscription) {
        return NextResponse.json(
          { error: "You already have an active weekly subscription for this class" },
          { status: 400 }
        )
      }

      const startDate = new Date(classSession.startTime)
      const recurringInterval =
        "billingInterval" in bookingOffer ? bookingOffer.billingInterval : "week"
      const recurringIntervalCount =
        "intervalCount" in bookingOffer ? bookingOffer.intervalCount : 1
      const recurringLabel = bookingOffer.label
      const recurringCadenceLabel = `${recurringIntervalCount > 1 ? `${recurringIntervalCount} ` : ""}${recurringInterval}${recurringIntervalCount > 1 ? "s" : ""}`
      const recurringDescription =
        bookingOffer.description || `${recurringCadenceLabel} access to this class.`
      const recurringProduct = await stripe.products.create(
        {
          name: `${classSession.classType.name} - ${recurringLabel}`,
          description: recurringDescription,
          metadata: {
            studioId: studio.id,
            classTypeId: classSession.classType.id,
          },
        },
        {
          stripeAccount: paymentAccount.accountId!,
        }
      )

      const weeklySubscription = await stripe.subscriptions.create(
        {
          customer: stripeCustomerId,
          collection_method: "charge_automatically",
          payment_behavior: "default_incomplete",
          payment_settings: {
            save_default_payment_method: "on_subscription",
          },
          items: [
            {
              price_data: {
                currency,
                unit_amount: recurringAmountMinor,
                recurring: {
                  interval: recurringInterval,
                  interval_count: recurringIntervalCount,
                },
                product: recurringProduct.id,
              },
            },
          ],
          metadata: {
            type: "class_booking_subscription",
            studioId: studio.id,
            clientId: client.id,
            classSessionId: classSession.id,
            classTypeId: classSession.classType.id,
            teacherId: classSession.teacher.id,
            locationId: classSession.location.id,
            anchorWeekdayUtc: String(startDate.getUTCDay()),
            anchorMinutesUtc: String(startDate.getUTCHours() * 60 + startDate.getUTCMinutes()),
            anchorStartTime: startDate.toISOString(),
            offerId: bookingOffer.id,
            offerLabel: recurringLabel,
            recurringInterval,
            recurringIntervalCount: String(recurringIntervalCount),
            waitlistClaimId: validWaitlistClaimId || "",
            ...(attributedTrackingCode ? { trackingCode: attributedTrackingCode } : {}),
          },
          expand: ["latest_invoice.payment_intent", "latest_invoice"],
        },
        {
          stripeAccount: paymentAccount.accountId!,
        }
      )

      let subscriptionPaymentIntent = resolveSubscriptionInvoicePaymentIntent(weeklySubscription.latest_invoice)
      if (!subscriptionPaymentIntent) {
        const latestInvoiceId = subscriptionLatestInvoiceId(weeklySubscription.latest_invoice)
        const refreshedInvoice = latestInvoiceId
          ? await stripe.invoices.retrieve(
              latestInvoiceId,
              { expand: ["payment_intent", "confirmation_secret"] },
              { stripeAccount: paymentAccount.accountId! }
            )
          : null
        subscriptionPaymentIntent = resolveSubscriptionInvoicePaymentIntent(refreshedInvoice)
      }

      if (!subscriptionPaymentIntent) {
        await stripe.subscriptions.cancel(
          weeklySubscription.id,
          {},
          { stripeAccount: paymentAccount.accountId! }
        ).catch(() => {
          // Best effort cleanup for incomplete subscriptions
        })
        return NextResponse.json(
          { error: "Could not initialize weekly subscription payment. Please try again." },
          { status: 400 }
        )
      }

      const weeklySubscriptionPeriodEnd =
        (weeklySubscription as Stripe.Subscription & { current_period_end?: number }).current_period_end

      await stripe.paymentIntents.update(
        subscriptionPaymentIntent.id,
        {
          metadata: {
            clientId: client.id,
            studioId: studio.id,
            classSessionId: classSession.id,
            className: classSession.classType.name,
            classDate: new Date(classSession.startTime).toISOString(),
            teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
            locationName: classSession.location.name,
            bookingType: "recurring",
            offerId: bookingOffer.id,
            offerLabel: recurringLabel,
            creditsPurchased: "1",
            packSize: "",
            autoRenew: "false",
            unitClassPriceCents: String(recurringAmountMinor),
            unitClassPriceMinor: String(recurringAmountMinor),
            recurringInterval,
            recurringIntervalCount: String(recurringIntervalCount),
            stripeSubscriptionId: weeklySubscription.id,
            waitlistClaimId: validWaitlistClaimId || "",
            nextChargeAt:
              typeof weeklySubscriptionPeriodEnd === "number"
                ? new Date(weeklySubscriptionPeriodEnd * 1000).toISOString()
                : "",
            ...(attributedTrackingCode ? { trackingCode: attributedTrackingCode } : {}),
          },
        },
        {
          stripeAccount: paymentAccount.accountId!,
        }
      )

      const payment = await db.payment.create({
        data: {
          amount: recurringAmountMinor,
          currency,
          status: "PENDING",
          stripePaymentIntentId: subscriptionPaymentIntent.id,
          stripeConnectedAccountId: paymentAccount.accountId,
          description: `${classSession.classType.name} - ${recurringLabel}`,
          studioId: studio.id,
          clientId: client.id,
        },
      })

      return NextResponse.json({
        clientSecret: subscriptionPaymentIntent.clientSecret,
        paymentIntentId: subscriptionPaymentIntent.id,
        paymentId: payment.id,
        connectedAccountId: paymentAccount.accountId,
        amount: recurringAmountMinor,
        currency,
        bookingType: "recurring",
        offerId: bookingOffer.id,
        creditsPurchased: 1,
        autoRenew: false,
        subscriptionId: weeklySubscription.id,
      })
    }

    let creditsPurchased = 1
    if (bookingType === "pack") {
      creditsPurchased = packSize
    }

    const totalAmount = calculateBookingFlowPrice({
      basePrice: classSession.classType.price,
      bookingType,
      flow: bookingFlow,
      packSize,
      offerId: bookingOffer.id,
    })
    const amountMinor = toMinorCurrencyAmount(totalAmount, currency)
    const platformFee = calculatePlatformFee(amountMinor)

    const paymentIntent = await stripe.paymentIntents.create(
      {
        amount: amountMinor,
        currency,
        customer: stripeCustomerId,
        application_fee_amount: platformFee,
        automatic_payment_methods: {
          enabled: true,
        },
        ...(bookingType === "pack" && autoRenew ? { setup_future_usage: "off_session" as const } : {}),
        metadata: {
          clientId: client.id,
          studioId: studio.id,
          classSessionId: classSession.id,
          className: classSession.classType.name,
          classDate: new Date(classSession.startTime).toISOString(),
          teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
          locationName: classSession.location.name,
          bookingType,
          offerId: bookingOffer.id,
          offerLabel: bookingOffer.label,
          creditsPurchased: String(creditsPurchased),
          packSize: bookingType === "pack" ? String(packSize) : "",
          autoRenew: bookingType === "pack" ? String(autoRenew) : "",
          unitClassPriceCents: String(unitClassPriceMinor),
          unitClassPriceMinor: String(unitClassPriceMinor),
          waitlistClaimId: validWaitlistClaimId || "",
          ...(attributedTrackingCode ? { trackingCode: attributedTrackingCode } : {}),
        },
      },
      {
        stripeAccount: paymentAccount.accountId!,
      }
    )

    const payment = await db.payment.create({
      data: {
        amount: amountMinor,
        currency,
        status: "PENDING",
        stripePaymentIntentId: paymentIntent.id,
        stripeConnectedAccountId: paymentAccount.accountId,
        description: `${classSession.classType.name} - ${bookingOffer.label}`,
        studioId: studio.id,
        clientId: client.id,
      },
    })

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      connectedAccountId: paymentAccount.accountId,
      amount: amountMinor,
      currency,
      bookingType,
      offerId: bookingOffer.id,
      creditsPurchased,
      autoRenew: bookingType === "pack" ? autoRenew : false,
    })
  } catch (error) {
    console.error("Error creating payment intent:", error)
    const message = error instanceof Error ? error.message : "Failed to create payment"
    if (message === "Class is full" || message === "Waitlist claim is no longer available") {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to create payment" }, { status: 500 })
  }
}
