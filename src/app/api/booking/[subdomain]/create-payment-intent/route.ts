import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeSocialTrackingCode } from "@/lib/social-tracking"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { resolveCustomerCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"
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
import {
  clientHasActiveMembershipForBookingWindow,
  getBookingStartDate,
  getEffectiveMaxAdvanceBookingDays,
  isInstantWithinAdvanceBookingWindow,
} from "@/lib/booking-window"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import { getClientCreditBalance } from "@/lib/location-scoped-credits"
import { buildBookingCashAllocations } from "@/lib/booking-cash-allocation"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import { PAYMENT_PROVIDER_RYFT } from "@/lib/payments/provider"
import { resolveRyftPaymentRoute } from "@/lib/ryft-payment-routing"
import {
  buildRyftInitialRecurringDetail,
  createRyftCheckoutPayment,
  RyftPaymentOperationError,
  type RyftCheckoutContext,
} from "@/lib/ryft-payment-service"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"

function normalizeRequestedBookingType(value: unknown, fallback: BookingFlowMode): BookingFlowMode {
  if (value === "intro" || value === "single" || value === "recurring" || value === "pack") {
    return value
  }
  return fallback
}

function normalizeRequestedPackSize(value: unknown, allowedPackSizes: number[]) {
  const parsed = Number(value)
  return allowedPackSizes.includes(parsed) ? parsed : allowedPackSizes[0] || 1
}

function normalizeSeatQuantity(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 1
  return Math.min(10, Math.max(1, Math.trunc(parsed)))
}

function normalizeClassSessionQuantities(
  primaryId: unknown,
  idsValue: unknown,
  quantitiesValue: unknown,
  fallbackQuantity: number
) {
  const ids: string[] = []
  const quantities = new Map<string, number>()

  if (typeof primaryId === "string" && primaryId.trim()) ids.push(primaryId.trim())
  if (Array.isArray(idsValue)) {
    ids.push(...idsValue.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0).map((entry) => entry.trim()))
  }
  if (Array.isArray(quantitiesValue)) {
    for (const entry of quantitiesValue) {
      if (!entry || typeof entry !== "object") continue
      const classSessionId = "classSessionId" in entry && typeof entry.classSessionId === "string" ? entry.classSessionId.trim() : ""
      if (!classSessionId) continue
      const quantity = normalizeSeatQuantity("quantity" in entry ? entry.quantity : fallbackQuantity)
      ids.push(classSessionId)
      quantities.set(classSessionId, quantity)
    }
  }

  return Array.from(new Set(ids))
    .slice(0, 12)
    .map((classSessionId) => ({
      classSessionId,
      quantity: quantities.get(classSessionId) || fallbackQuantity,
    }))
}

// POST - Create payment setup for booking flow.
// - single/pack: PaymentIntent
// - recurring: normal PaymentIntent + saved card for internal membership rebilling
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
      useCredit: rawUseCredit,
      waitlistClaimId,
      currency: rawExpectedCurrency,
    } = body
    const expectedCurrency =
      typeof rawExpectedCurrency === "string" && /^[a-z]{3}$/i.test(rawExpectedCurrency.trim())
        ? normalizeCurrencyCode(rawExpectedCurrency)
        : null
    if (rawExpectedCurrency !== undefined && !expectedCurrency) {
      return NextResponse.json({ error: "Payment currency is invalid" }, { status: 400 })
    }
    const seatQuantity = normalizeSeatQuantity(body?.quantity)
    const classSessionQuantities = normalizeClassSessionQuantities(
      classSessionId,
      body?.classSessionIds,
      body?.classSessionQuantities,
      seatQuantity
    )
    const classSessionIds = classSessionQuantities.map((entry) => entry.classSessionId)
    const isMultiSessionCheckout = classSessionIds.length > 1

    if (
      classSessionIds.length === 0 ||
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
        subdomain: true,
        paymentProvider: true,
        stripeAccountId: true,
        stripeChargesEnabled: true,
        backupStripeEnabled: true,
        stripePayoutsEnabled: true,
        stripeOnboardingComplete: true,
        stripeCurrency: true,
        country: true,
        timezone: true,
        locationScopedCreditsEnabled: true,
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
      where: { id: classSessionIds[0], studioId: studio.id },
      include: {
        classType: true,
        teacher: { include: { user: true } },
        location: true,
      },
    })

    if (!classSession) {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }

    const classSessions = isMultiSessionCheckout
      ? await db.classSession.findMany({
          where: { id: { in: classSessionIds }, studioId: studio.id },
          include: {
            classType: true,
            teacher: { include: { user: true } },
            location: true,
          },
        })
      : [classSession]

    if (classSessions.length !== classSessionIds.length) {
      return NextResponse.json({ error: "One or more selected classes could not be found" }, { status: 404 })
    }

    const orderedClassSessions = classSessionIds.map((id) => classSessions.find((session) => session.id === id)!).filter(Boolean)
    const incompatibleSession = orderedClassSessions.find((session) => session.location.id !== classSession.location.id)
    if (incompatibleSession) {
      return NextResponse.json(
        { error: "Please choose classes from the same location for one checkout" },
        { status: 400 }
      )
    }
    const quantityForSession = (sessionId: string) =>
      classSessionQuantities.find((entry) => entry.classSessionId === sessionId)?.quantity || seatQuantity
    const totalBookedSeats = classSessionQuantities.reduce((sum, entry) => sum + entry.quantity, 0)

    const decodedClient = await verifyClientTokenFromRequest(request, subdomain)
    if (!decodedClient || decodedClient.studioId !== studio.id) {
      return NextResponse.json({ error: "Please sign in before booking" }, { status: 401 })
    }
    const client = await db.client.findFirst({
      where: { id: decodedClient.clientId, studioId: studio.id, isActive: true },
    })
    if (!client) {
      return NextResponse.json({ error: "Client account not found" }, { status: 401 })
    }
    const canUseStoredPaymentMethod = true

    const provider = resolvePaymentProviderForStudio(studio)
    const stripePaymentRoute =
      provider === PAYMENT_PROVIDER_RYFT
        ? null
        : resolveStripePaymentRoute(studio, {
            locationId: classSession.location.id,
            currency: studio.stripeCurrency,
          })
    let ryftPaymentRoute: Awaited<ReturnType<typeof resolveRyftPaymentRoute>> | null = null
    if (provider === PAYMENT_PROVIDER_RYFT) {
      try {
        ryftPaymentRoute = await resolveRyftPaymentRoute({
          studioId: studio.id,
          locationId: classSession.location.id,
          ...(expectedCurrency ? { currency: expectedCurrency } : {}),
        })
      } catch (error) {
        return NextResponse.json(
          {
            error:
              error instanceof Error
                ? error.message
                : "Payment routing changed. Reload before continuing.",
          },
          { status: 409 }
        )
      }
    }
    if (stripePaymentRoute) {
      try {
        await verifyStripePaymentRouteCanCharge(stripePaymentRoute)
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "This studio has not set up payments yet" },
          { status: 400 }
        )
      }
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
      (bookingType === "pack" || bookingType === "intro") && "packSize" in bookingOffer
        ? bookingOffer.packSize
        : normalizeRequestedPackSize(rawPackSize, bookingFlow.packSizes)
    const autoRenew =
      bookingType === "pack" && "autoRenewEnabled" in bookingOffer
        ? bookingOffer.autoRenewEnabled === true && rawAutoRenew === true
        : bookingType === "pack"
          ? bookingFlow.autoRenewPackEnabled && rawAutoRenew === true
          : false

    if (orderedClassSessions.some((session) => new Date(session.startTime) < new Date())) {
      return NextResponse.json({ error: "One of the selected classes has already started" }, { status: 400 })
    }

    const bookingWindowTimeZone = resolveClassSessionTimeZone({
      classSessionTimeZone: classSession.timezone,
      locationTimeZone: classSession.location.timezone,
      studioTimeZone: studio.timezone,
      country: studio.country,
    })
    const hasActiveMembership = client
      ? await clientHasActiveMembershipForBookingWindow(db, {
          studioId: studio.id,
          clientId: client.id,
          locationId: classSession.location.id,
        })
      : false
    const maxAdvanceBookingDays = getEffectiveMaxAdvanceBookingDays(studio.appConfig?.bookingFlowConfig, {
      hasActiveMembership,
    })
    const bookingStartDate = getBookingStartDate(studio.appConfig?.bookingFlowConfig)
    if (orderedClassSessions.some((session) => !isInstantWithinAdvanceBookingWindow({
      instant: session.startTime,
      timeZone: bookingWindowTimeZone,
      maxAdvanceBookingDays,
      bookingStartDate,
    }))) {
      return NextResponse.json({ error: "This class is outside the studio booking window" }, { status: 400 })
    }

    const existingBooking = await db.booking.findFirst({
      where: {
        clientId: client.id,
        classSessionId: { in: classSessionIds },
        status: { in: ["CONFIRMED", "PENDING"] },
      },
      select: { id: true },
    })

    if (existingBooking && (isMultiSessionCheckout || seatQuantity === 1)) {
      return NextResponse.json({ error: "You have already booked one of these classes" }, { status: 400 })
    }

    if (bookingType === "intro") {
      const previousBooking = await db.booking.findFirst({
        where: {
          clientId: client.id,
          studioId: studio.id,
          status: { not: "CANCELLED" },
        },
        select: { id: true },
      })

      if (previousBooking) {
        return NextResponse.json(
          { error: "Sorry, intro offers are only available for your first booking." },
          { status: 400 }
        )
      }
    }

    if (waitlistClaimId && (totalBookedSeats > 1 || isMultiSessionCheckout)) {
      return NextResponse.json({ error: "Waitlist claims can only book one spot" }, { status: 400 })
    }

    const validWaitlistClaimId = await db.$transaction(async (tx) => {
      for (const session of orderedClassSessions) {
        await lockClassSession(tx, session.id)
        await expireWaitlistHolds(tx, session.id)
      }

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

      for (const session of orderedClassSessions) {
        const availability = await getClassAvailabilityWithWaitlist(tx, session.id, {
          ignoreWaitlistId: validWaitlistClaim?.id || null,
        })
        if (!availability || availability.spotsLeft < quantityForSession(session.id)) {
          throw new Error("Class is full")
        }
      }

      return validWaitlistClaim?.id || null
    })

    const runtime = stripePaymentRoute ? getStripeRuntimeForRoute(stripePaymentRoute) : null
    const stripe = runtime?.stripe || null
    const stripeCustomerId = runtime
      ? await ensureStripeCustomerForRuntime({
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
      : null
    const savedCard = canUseStoredPaymentMethod && runtime && stripeCustomerId
      ? await resolveCustomerCardOnFileForRuntime({
          runtime,
          customerId: stripeCustomerId,
        }).catch((error) => {
          console.error("Failed to resolve saved card for booking checkout:", error)
          return null
        })
      : null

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

    const currency = normalizeCurrencyCode(
      ryftPaymentRoute?.currency || stripePaymentRoute?.currency || studio.stripeCurrency
    )
    const unitClassPriceMinor = toMinorCurrencyAmount(classSession.classType.price, currency)
    const bookingSeatPrices = orderedClassSessions.flatMap((session) => {
      const sessionFlow = resolveClassBookingFlowForLocation({
        studioConfig: studio.appConfig?.bookingFlowConfig,
        classOverride: session.classType.bookingFlowConfig,
        locationId: session.location.id,
        locationName: session.location.name,
      })
      const sessionOffer = resolveBookingFlowOffer(
        sessionFlow,
        "single",
        sessionFlow.defaultSelection.mode === "single" ? sessionFlow.defaultSelection.offerId : null
      )
      const price = calculateBookingFlowPrice({
        basePrice: session.classType.price,
        bookingType: "single",
        flow: sessionFlow,
        offerId: sessionOffer?.id,
      })
      return Array.from({ length: quantityForSession(session.id) }, (_, index) => ({
        classSessionId: session.id,
        seatNumber: index + 1,
        priceMajor: price,
      }))
    })
    const singleSeatPrices = bookingSeatPrices.map((entry) => entry.priceMajor)
    const existingCreditBalance = bookingType === "single" && rawUseCredit !== true
      ? 0
      : await db.$transaction((tx) =>
          getClientCreditBalance(tx, {
            studio,
            studioId: studio.id,
            clientId: client.id,
            locationId: classSession.location.id,
          })
        )
    const existingCreditsAppliedFor = (includedCredits: number) =>
      Math.min(existingCreditBalance, Math.max(0, singleSeatPrices.length - includedCredits))
    const extraDropInAmountAfterExistingCredits = (includedCredits: number) => {
      const existingCreditsApplied = existingCreditsAppliedFor(includedCredits)
      return singleSeatPrices
        .slice(Math.max(0, includedCredits + existingCreditsApplied))
        .reduce((sum, price) => sum + price, 0)
    }
    if (bookingType === "recurring") {
      if (!("billingInterval" in bookingOffer)) {
        return NextResponse.json({ error: "This class does not have a matching membership offer" }, { status: 400 })
      }
      const recurringBaseAmount = calculateBookingFlowPrice({
        basePrice: classSession.classType.price,
        bookingType,
        flow: bookingFlow,
        offerId: bookingOffer.id,
      })
      const existingMembership = await db.clientBookingPlan.findFirst({
        where: {
          studioId: studio.id,
          clientId: client.id,
          kind: "MEMBERSHIP",
          title: bookingOffer.label,
          locationId: classSession.location.id,
          status: { in: ["active", "pending_payment", "ending"] },
        },
        select: { id: true },
      })

      if (existingMembership) {
        return NextResponse.json(
          { error: "You already have this membership on your account" },
          { status: 400 }
        )
      }

      const intervalStart = new Date()
      const intervalEnd = new Date(intervalStart)
      if (bookingOffer.billingInterval === "month") {
        intervalEnd.setMonth(intervalEnd.getMonth() + bookingOffer.intervalCount)
      } else {
        intervalEnd.setDate(intervalEnd.getDate() + bookingOffer.intervalCount * 7)
      }
      const recurringLabel = bookingOffer.label
      const creditsPerInterval = bookingOffer.creditsPerInterval || 1
      const existingCreditsApplied = existingCreditsAppliedFor(creditsPerInterval)
      const recurringTotalAmount = recurringBaseAmount + extraDropInAmountAfterExistingCredits(creditsPerInterval)
      const recurringAmountMinor = toMinorCurrencyAmount(recurringTotalAmount, currency)
      const bookingCashAllocations = buildBookingCashAllocations({
        seats: bookingSeatPrices,
        creditFundedSeatCount: creditsPerInterval + existingCreditsApplied,
        currency,
      })
      const recurringContext: RyftCheckoutContext = {
        kind: "booking",
        storedCredentialUsage: "RECURRING",
        consentSource: "booking_membership_checkout",
        requiresStoredCredential: true,
        clientId: client.id,
        studioId: studio.id,
        classSessionId: classSession.id,
        classSessionIds,
        classSessionQuantities,
        sessionCount: orderedClassSessions.length,
        className: classSession.classType.name,
        classDate: new Date(classSession.startTime).toISOString(),
        teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
        locationName: classSession.location.name,
        locationId: classSession.location.id,
        bookingType: "recurring",
        offerId: bookingOffer.id,
        offerLabel: recurringLabel,
        creditsPurchased: creditsPerInterval,
        includedCredits: creditsPerInterval,
        existingCreditsApplied,
        offerBaseAmountMajor: recurringBaseAmount,
        extraDropInAmountMajor: recurringTotalAmount - recurringBaseAmount,
        quantity: seatQuantity,
        totalBookedSeats,
        autoRenew: true,
        recurringInterval: bookingOffer.billingInterval,
        recurringIntervalCount: bookingOffer.intervalCount,
        currentIntervalStart: intervalStart.toISOString(),
        currentIntervalEnd: intervalEnd.toISOString(),
        nextChargeAt: intervalEnd.toISOString(),
        waitlistClaimId: validWaitlistClaimId,
        trackingCode: attributedTrackingCode,
      }
      if (ryftPaymentRoute) {
        const checkout = await createRyftCheckoutPayment({
          studioId: studio.id,
          client: {
            id: client.id,
            email: client.email,
            firstName: client.firstName,
            lastName: client.lastName,
            phone: client.phone,
            studioId: studio.id,
          },
          route: ryftPaymentRoute,
          amountMinor: recurringAmountMinor,
          currency,
          description: `${classSession.classType.name} - ${recurringLabel}`,
          checkoutContext: recurringContext,
          paymentType: "Recurring",
          rebillingDetail: buildRyftInitialRecurringDetail({
            intervalStart,
            intervalEnd,
          }),
          returnUrl: `${request.nextUrl.origin}/${subdomain}/book`,
          merchantName: studio.name,
          paymentOverrides: {
            bookingCashAllocations: bookingCashAllocations as never,
          },
        })
        return NextResponse.json({
          ...checkout,
          bookingType: "recurring",
          offerId: bookingOffer.id,
          creditsPurchased: creditsPerInterval,
          quantity: seatQuantity,
          autoRenew: true,
        })
      }
      if (!stripe || !runtime || !stripePaymentRoute || !stripeCustomerId) {
        throw new Error("Stripe payment runtime is unavailable")
      }
      const paymentIntent = await stripe.paymentIntents.create(
        {
          amount: recurringAmountMinor,
          currency,
          customer: stripeCustomerId,
          automatic_payment_methods: {
            enabled: true,
            allow_redirects: "never",
          },
          setup_future_usage: "off_session",
          metadata: {
            clientId: client.id,
            studioId: studio.id,
            classSessionId: classSession.id,
            classSessionIds: JSON.stringify(classSessionIds),
            classSessionQuantities: JSON.stringify(classSessionQuantities),
            sessionCount: String(orderedClassSessions.length),
            className: classSession.classType.name,
            classDate: new Date(classSession.startTime).toISOString(),
            teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
            locationName: classSession.location.name,
            bookingType: "recurring",
            offerId: bookingOffer.id,
            offerLabel: recurringLabel,
            creditsPurchased: String(creditsPerInterval),
            includedCredits: String(creditsPerInterval),
            existingCreditsApplied: String(existingCreditsApplied),
            offerBaseAmountMajor: String(recurringBaseAmount),
            extraDropInAmountMajor: String(recurringTotalAmount - recurringBaseAmount),
            quantity: String(seatQuantity),
            totalBookedSeats: String(totalBookedSeats),
            packSize: "",
            autoRenew: "true",
            unitClassPriceCents: String(recurringAmountMinor),
            unitClassPriceMinor: String(recurringAmountMinor),
            recurringInterval: bookingOffer.billingInterval,
            recurringIntervalCount: String(bookingOffer.intervalCount),
            creditsPerInterval: String(creditsPerInterval),
            currentIntervalStart: intervalStart.toISOString(),
            currentIntervalEnd: intervalEnd.toISOString(),
            nextChargeAt: intervalEnd.toISOString(),
            waitlistClaimId: validWaitlistClaimId || "",
            ...getStripeMetadata(stripePaymentRoute.processor),
            ...(attributedTrackingCode ? { trackingCode: attributedTrackingCode } : {}),
          },
        },
        getStripeRequestOptions(runtime)
      )

      const payment = await db.payment.create({
        data: {
          amount: recurringAmountMinor,
          currency,
          status: "PENDING",
          provider: "STRIPE",
          providerAccountScopeId: stripePaymentRoute.accountScopeId,
          stripePaymentIntentId: paymentIntent.id,
          stripeConnectedAccountId: stripePaymentRoute.accountScopeId,
          stripeProcessor: stripePaymentRoute.processor,
          description: `${classSession.classType.name} - ${recurringLabel}`,
          bookingCashAllocations,
          studioId: studio.id,
          clientId: client.id,
        },
      })

      return NextResponse.json({
        provider: "STRIPE",
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        paymentId: payment.id,
        connectedAccountId: runtime.connectedAccountId,
        publishableKey: runtime.publishableKey,
        amount: recurringAmountMinor,
        currency,
        savedCard,
        savedPaymentMethod: savedCard,
        bookingType: "recurring",
        offerId: bookingOffer.id,
        creditsPurchased: creditsPerInterval,
        quantity: seatQuantity,
        autoRenew: true,
      })
    }

    let creditsPurchased = totalBookedSeats
    if (bookingType === "pack" || bookingType === "intro") {
      creditsPurchased = packSize
    }

    const baseTotalAmount = calculateBookingFlowPrice({
      basePrice: classSession.classType.price,
      bookingType,
      flow: bookingFlow,
      packSize,
      offerId: bookingOffer.id,
    })
    const existingCreditsApplied = bookingType === "single" ? existingCreditsAppliedFor(0) : existingCreditsAppliedFor(creditsPurchased)
    const totalAmount = bookingType === "single"
      ? singleSeatPrices.slice(existingCreditsApplied).reduce((sum, price) => sum + price, 0)
      : baseTotalAmount + extraDropInAmountAfterExistingCredits(creditsPurchased)
    const amountMinor = toMinorCurrencyAmount(totalAmount, currency)
    const bookingCashAllocations = buildBookingCashAllocations({
      seats: bookingSeatPrices,
      creditFundedSeatCount:
        bookingType === "single"
          ? existingCreditsApplied
          : creditsPurchased + existingCreditsApplied,
      currency,
    })

    if (amountMinor <= 0) {
      return NextResponse.json(
        { error: "No payment is required for this booking. Please confirm with credits instead." },
        { status: 400 }
      )
    }

    const checkoutContext: RyftCheckoutContext = {
      kind: "booking",
      storedCredentialUsage:
        bookingType === "pack" && autoRenew ? "UNSCHEDULED" : undefined,
      savedCredentialUsage:
        bookingType === "pack" && autoRenew
          ? undefined
          : canUseStoredPaymentMethod
            ? "UNSCHEDULED"
            : undefined,
      consentSource:
        bookingType === "pack" && autoRenew
          ? "booking_pack_auto_renew_checkout"
          : undefined,
      requiresStoredCredential: bookingType === "pack" && autoRenew,
      clientId: client.id,
      studioId: studio.id,
      classSessionId: classSession.id,
      classSessionIds,
      classSessionQuantities,
      sessionCount: orderedClassSessions.length,
      className: classSession.classType.name,
      classDate: new Date(classSession.startTime).toISOString(),
      teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
      locationName: classSession.location.name,
      locationId: classSession.location.id,
      bookingType,
      offerId: bookingOffer.id,
      offerLabel: bookingOffer.label,
      creditsPurchased,
      includedCredits: creditsPurchased,
      existingCreditsApplied,
      offerBaseAmountMajor: baseTotalAmount,
      extraDropInAmountMajor: totalAmount - baseTotalAmount,
      quantity: seatQuantity,
      totalBookedSeats,
      packSize: bookingType === "pack" || bookingType === "intro" ? packSize : null,
      autoRenew: bookingType === "pack" ? autoRenew : false,
      packExpiresAfterDays:
        (bookingType === "pack" || bookingType === "intro") &&
        "expiresAfterDays" in bookingOffer &&
        bookingOffer.expiresAfterDays
          ? bookingOffer.expiresAfterDays
          : null,
      unitClassPriceMinor,
      waitlistClaimId: validWaitlistClaimId,
      trackingCode: attributedTrackingCode,
    }
    if (ryftPaymentRoute) {
      const checkout = await createRyftCheckoutPayment({
        studioId: studio.id,
        client: {
          id: client.id,
          email: client.email,
          firstName: client.firstName,
          lastName: client.lastName,
          phone: client.phone,
          studioId: studio.id,
        },
        route: ryftPaymentRoute,
        amountMinor,
        currency,
        description: `${classSession.classType.name} - ${bookingOffer.label}`,
        checkoutContext,
        paymentType:
          bookingType === "pack" && autoRenew ? "Unscheduled" : "Standard",
        returnUrl: `${request.nextUrl.origin}/${subdomain}/book`,
        merchantName: studio.name,
        paymentOverrides: {
          bookingCashAllocations: bookingCashAllocations as never,
        },
      })
      return NextResponse.json({
        ...checkout,
        bookingType,
        offerId: bookingOffer.id,
        creditsPurchased,
        quantity: seatQuantity,
        autoRenew: bookingType === "pack" ? autoRenew : false,
      })
    }
    if (!stripe || !runtime || !stripePaymentRoute || !stripeCustomerId) {
      throw new Error("Stripe payment runtime is unavailable")
    }
    const paymentIntent = await stripe.paymentIntents.create(
      {
        amount: amountMinor,
        currency,
        customer: stripeCustomerId,
        automatic_payment_methods: {
          enabled: true,
          allow_redirects: "never",
        },
        setup_future_usage: "off_session",
        metadata: {
          clientId: client.id,
          studioId: studio.id,
          classSessionId: classSession.id,
          classSessionIds: JSON.stringify(classSessionIds),
          classSessionQuantities: JSON.stringify(classSessionQuantities),
          sessionCount: String(orderedClassSessions.length),
          className: classSession.classType.name,
          classDate: new Date(classSession.startTime).toISOString(),
          teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
          locationName: classSession.location.name,
          bookingType,
          offerId: bookingOffer.id,
          offerLabel: bookingOffer.label,
          creditsPurchased: String(creditsPurchased),
          includedCredits: String(creditsPurchased),
          existingCreditsApplied: String(existingCreditsApplied),
          offerBaseAmountMajor: String(baseTotalAmount),
          extraDropInAmountMajor: String(totalAmount - baseTotalAmount),
          quantity: String(seatQuantity),
          totalBookedSeats: String(totalBookedSeats),
          packSize: bookingType === "pack" || bookingType === "intro" ? String(packSize) : "",
          autoRenew: bookingType === "pack" ? String(autoRenew) : "",
          packExpiresAfterDays:
            (bookingType === "pack" || bookingType === "intro") && "expiresAfterDays" in bookingOffer && bookingOffer.expiresAfterDays
              ? String(bookingOffer.expiresAfterDays)
              : "",
          unitClassPriceCents: String(unitClassPriceMinor),
          unitClassPriceMinor: String(unitClassPriceMinor),
          waitlistClaimId: validWaitlistClaimId || "",
          ...getStripeMetadata(stripePaymentRoute.processor),
          ...(attributedTrackingCode ? { trackingCode: attributedTrackingCode } : {}),
        },
      },
      getStripeRequestOptions(runtime)
    )

    const payment = await db.payment.create({
      data: {
        amount: amountMinor,
        currency,
        status: "PENDING",
        provider: "STRIPE",
        providerAccountScopeId: stripePaymentRoute.accountScopeId,
        stripePaymentIntentId: paymentIntent.id,
        stripeConnectedAccountId: stripePaymentRoute.accountScopeId,
        stripeProcessor: stripePaymentRoute.processor,
        description: `${classSession.classType.name} - ${bookingOffer.label}`,
        bookingCashAllocations,
        studioId: studio.id,
        clientId: client.id,
      },
    })

    return NextResponse.json({
      provider: "STRIPE",
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      connectedAccountId: runtime.connectedAccountId,
      publishableKey: runtime.publishableKey,
      amount: amountMinor,
      currency,
      savedCard,
      savedPaymentMethod: savedCard,
      bookingType,
      offerId: bookingOffer.id,
      creditsPurchased,
      quantity: seatQuantity,
      autoRenew: bookingType === "pack" ? autoRenew : false,
    })
  } catch (error) {
    console.error("Error creating payment intent:", error)
    const message = error instanceof Error ? error.message : "Failed to create payment"
    if (
      message === "Class is full" ||
      message === "Waitlist claim is no longer available" ||
      (error instanceof RyftPaymentOperationError && !error.ambiguous)
    ) {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to create payment" }, { status: 500 })
  }
}
