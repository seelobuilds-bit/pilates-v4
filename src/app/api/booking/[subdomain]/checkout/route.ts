import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { PLACE_HOLDING_BOOKING_STATUSES } from "@/lib/class-capacity"
import { waiverBlockForBooking } from "@/lib/studio-waiver"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { normalizeSocialTrackingCode } from "@/lib/social-tracking"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"
import {
  getBookingStartDate,
  getMaxAdvanceBookingDays,
  isInstantWithinAdvanceBookingWindow,
} from "@/lib/booking-window"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import { formatFriendlyDateTime } from "@/lib/plain-words"
import { paymentLocationScopeKey } from "@/lib/payments/payment-routing"
import { paymentProviderRuntimeEnvironment } from "@/lib/payments/provider-platform-runtime"
import {
  legacyStudioStripeInfrastructureRetiredResponse,
  legacyStudioStripeInfrastructureEnabled,
} from "@/lib/payments/legacy-studio-stripe-infrastructure"
import { getAppBaseUrl } from "@/lib/studio-links"

// Retired November 2026. This older checkout had no member sign-in and matched a typed email to
// an existing member's account and saved card. Nothing calls it any more (the booking pages, embed
// and apps use create-payment-intent with a sign-in), so it answers "gone" for everyone. The code
// below is kept only for reference and for the older source checks; it never runs.
const OLD_GUEST_CHECKOUT_RETIRED = true

// POST - Create a checkout session for booking
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  if (OLD_GUEST_CHECKOUT_RETIRED) {
    return NextResponse.json(
      { error: "This checkout has moved. Please refresh the booking page and sign in to book.", code: "CHECKOUT_ROUTE_RETIRED" },
      { status: 410 }
    )
  }
  try {
    if (!legacyStudioStripeInfrastructureEnabled()) {
      return legacyStudioStripeInfrastructureRetiredResponse()
    }
    const { subdomain } = await params
    const body = await request.json()
    const { classSessionId, clientEmail, clientFirstName, clientLastName, trackingCode } = body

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

    // Get studio
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        country: true,
        timezone: true,
        stripeAccountId: true,
        stripeChargesEnabled: true,
        backupStripeEnabled: true,
        stripePayoutsEnabled: true,
        stripeOnboardingComplete: true,
        stripeCurrency: true,
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
        appConfig: { select: { bookingFlowConfig: true } },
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

    // Get class session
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

    // This older checkout charges the plain class price, so events (their own price, event rules)
    // are only booked on the booking page's event checkout, as in the app routes.
    if (classEventSettingsFromConfig(classSession.classType.bookingFlowConfig).isEvent) {
      const checkoutUrl = new URL(`/${encodeURIComponent(studio.subdomain)}/book`, request.nextUrl.origin)
      checkoutUrl.searchParams.set("classSessionId", classSession.id)
      return NextResponse.json(
        {
          error: "Events are booked on the booking page at their own price.",
          code: "EVENT_CHECKOUT_REQUIRED",
          checkoutUrl: checkoutUrl.toString(),
        },
        { status: 409 }
      )
    }

    // This endpoint is the historical Stripe Checkout path. Once any
    // provider-neutral route exists for the selected location, it must not be
    // possible to bypass the owner-selected account by calling this URL
    // directly. The current booking flow will use the canonical provider
    // checkout endpoint and will itself report a missing ON_SESSION route.
    const providerRouteConfigured = await db.paymentRoute.findFirst({
      where: {
        studioId: studio.id,
        locationId: classSession.location.id,
        locationScopeKey: paymentLocationScopeKey(classSession.location.id),
        environment: paymentProviderRuntimeEnvironment(),
      },
      select: { id: true },
    })
    if (providerRouteConfigured) {
      return NextResponse.json(
        {
          error: "This location uses the secure provider checkout.",
          code: "PROVIDER_CHECKOUT_REQUIRED",
        },
        { status: 409 }
      )
    }

    if (new Date(classSession.startTime) < new Date()) {
      return NextResponse.json({ error: "This class has already started" }, { status: 400 })
    }

    const bookingWindowTimeZone = resolveClassSessionTimeZone({
      classSessionTimeZone: classSession.timezone,
      locationTimeZone: classSession.location.timezone,
      studioTimeZone: studio.timezone,
      country: studio.country,
    })
    if (!isInstantWithinAdvanceBookingWindow({
      instant: classSession.startTime,
      timeZone: bookingWindowTimeZone,
      maxAdvanceBookingDays: getMaxAdvanceBookingDays(studio.appConfig?.bookingFlowConfig),
      bookingStartDate: getBookingStartDate(studio.appConfig?.bookingFlowConfig),
    })) {
      return NextResponse.json({ error: "This class is outside the studio booking window" }, { status: 400 })
    }

    const paymentRoute = resolveStripePaymentRoute(studio, {
      locationId: classSession.location.id,
      currency: studio.stripeCurrency,
    })
    try {
      await verifyStripePaymentRouteCanCharge(paymentRoute)
    } catch (error) {
      return NextResponse.json({
        error: error instanceof Error ? error.message : "This studio has not set up payments yet"
      }, { status: 400 })
    }

    // Check capacity
    const activeBookingsCount = await db.booking.count({
      where: {
        classSessionId: classSession.id,
        status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] },
      },
    })

    if (activeBookingsCount >= classSession.capacity) {
      return NextResponse.json({ error: "Class is full" }, { status: 400 })
    }

    // Get or create client
    let client = await db.client.findFirst({
      where: { 
        email: clientEmail, 
        studioId: studio.id 
      },
    })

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

    // Older hosted-checkout route (the booking pages no longer call it); it follows the same
    // Terms and waiver rule as every other customer booking route.
    const waiverBlock = await waiverBlockForBooking({ studioId: studio.id, clientId: client.id })
    if (waiverBlock) {
      return NextResponse.json(waiverBlock, { status: 409 })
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

    const runtime = getStripeRuntimeForRoute(paymentRoute)
    const stripe = runtime.stripe
    const stripeCustomerId = await ensureStripeCustomerForRuntime({
      runtime,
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

    const currency = normalizeCurrencyCode(paymentRoute.currency || studio.stripeCurrency)
    const amountMinor = toMinorCurrencyAmount(classSession.classType.price, currency)

    const normalizedTrackingCode = normalizeSocialTrackingCode(trackingCode)
    let attributedTrackingCode: string | null = null
    if (normalizedTrackingCode) {
      const trackingLink = await db.socialMediaTrackingLink.findFirst({
        where: {
          code: normalizedTrackingCode,
          studioId: studio.id
        },
        select: {
          id: true
        }
      })
      if (trackingLink) {
        attributedTrackingCode = normalizedTrackingCode
      }
    }

    // Create checkout session
    const baseUrl = getAppBaseUrl(request.nextUrl.origin)
    const checkoutSession = await stripe.checkout.sessions.create({
      mode: "payment",
      customer: stripeCustomerId,
      payment_method_types: ["card"],
      line_items: [
        {
          price_data: {
            currency,
            product_data: {
              name: classSession.classType.name,
              // Shown on the card company's payment page: the class's own day and time.
              description: `${formatFriendlyDateTime(classSession.startTime, bookingWindowTimeZone, { withYear: true })} with ${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
              metadata: {
                classTypeId: classSession.classType.id,
                classSessionId: classSession.id,
              },
            },
            unit_amount: amountMinor,
          },
          quantity: 1,
        },
      ],
      payment_intent_data: {
        setup_future_usage: "off_session",
        metadata: {
          clientId: client.id,
          studioId: studio.id,
          classSessionId: classSession.id,
          ...getStripeMetadata(paymentRoute.processor),
          ...(attributedTrackingCode ? { trackingCode: attributedTrackingCode } : {}),
        },
      },
      success_url: `${baseUrl}/${subdomain}/book?success=true&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/${subdomain}/book?canceled=true`,
      metadata: {
        clientId: client.id,
        studioId: studio.id,
        classSessionId: classSession.id,
        ...getStripeMetadata(paymentRoute.processor),
        ...(attributedTrackingCode ? { trackingCode: attributedTrackingCode } : {}),
      },
    }, getStripeRequestOptions(runtime))

    // Create pending payment record
    await db.payment.create({
      data: {
        amount: amountMinor,
        currency,
        status: "PENDING",
        stripeCheckoutSessionId: checkoutSession.id,
        stripeConnectedAccountId: paymentRoute.accountScopeId,
        stripeProcessor: paymentRoute.processor,
        description: `${classSession.classType.name}, ${formatFriendlyDateTime(classSession.startTime, bookingWindowTimeZone, { withYear: true })}`,
        studioId: studio.id,
        clientId: client.id,
      },
    })

    return NextResponse.json({ 
      checkoutUrl: checkoutSession.url,
      sessionId: checkoutSession.id,
      connectedAccountId: runtime.connectedAccountId,
      publishableKey: runtime.publishableKey,
    })
  } catch (error) {
    console.error("Error creating checkout session:", error)
    return NextResponse.json({ error: "Failed to create checkout session" }, { status: 500 })
  }
}
