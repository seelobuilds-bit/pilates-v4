import { NextRequest, NextResponse } from "next/server"
import { getIntroOfferEligibility, introIneligibleMessage, isClientIntroEligible } from "@/lib/intro-offer-eligibility"
import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { normalizeSocialTrackingCode } from "@/lib/social-tracking"
import { normalizeCurrencyCode, toMajorCurrencyAmount, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { resolveCustomerCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  isBackupStripeRequestedForStudio,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"
import { lockClassSession } from "@/lib/db-locks"
import { findOneClassADayConflict, OneClassADayError } from "@/lib/one-class-a-day-credits"
import { inferLocationCurrency, locationPaymentAccountCurrency } from "@/lib/location-currency"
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
import { newCustomersOnlyRuleError } from "@/lib/class-access-check"
import { CLASS_NEW_CUSTOMERS_ONLY_CODE } from "@/lib/class-access-rules"
import {
  clientHasActiveMembershipForBookingWindow,
  getBookingStartDate,
  getEffectiveMaxAdvanceBookingDays,
  isInstantWithinAdvanceBookingWindow,
} from "@/lib/booking-window"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import {
  applyDiscountToBookingCashAllocations,
  buildBookingCashAllocations,
} from "@/lib/booking-cash-allocation"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  buildBookingSettlementPlan,
  ChosenCreditGrantUnavailableError,
  hashBookingSettlementPlan,
  resolveExistingCreditFundingSnapshot,
} from "@/lib/booking-payment-settlement"
import { loadBookingPageFeatures } from "@/lib/booking-page-features"
import { classBookingLinkOpensWindow } from "@/lib/class-booking-link"
import { normalizeCreditGrantChoice } from "@/lib/booking-credit-choice"
import { decideExtraPlace, loadClientPlacesInClass, parseExtraPlaceRequest } from "@/lib/booking-extra-place"
import { waiverBlockForBooking } from "@/lib/studio-waiver"
import {
  classEventSettingsFromConfig,
  creditsMayPayFor,
  eventBookingRuleError,
  skipsBookingWindow,
} from "@/lib/class-event-settings"
import {
  normalizePromotionCode,
  promotionErrorResponse,
  promotionPurchaseTypeFromBookingType,
  releaseClientOpenCheckoutsForPromotion,
  releasePromotionReservation,
  reservePromotionForCheckout,
} from "@/lib/promotions"
import { paymentLocationScopeKey } from "@/lib/payments/payment-routing"
import { paymentRouteRenewalsConfigured } from "@/lib/payments/payment-routing-service"
import {
  getProviderCheckoutService,
  paymentProviderRuntimeEnvironment,
} from "@/lib/payments/provider-platform-runtime"
import { ProviderCheckoutError } from "@/lib/payments/provider-checkout-service"
import { ProviderExecutionResolutionError } from "@/lib/payments/provider-execution-resolver"
import { legacyStudioStripeInfrastructureEnabled } from "@/lib/payments/legacy-studio-stripe-infrastructure"
import {
  createProviderRecurringConsentEvidence,
  ONE_PAID_PERIOD_RECURRING_ACQUISITION,
  prepareProviderRecurringCheckoutCustomer,
  ProviderRecurringCheckoutError,
} from "@/lib/payments/provider-recurring-checkout"
import {
  createProviderCustomerSavedMethodConsentEvidence,
  isProviderCustomerSavedMethodConsentRequest,
} from "@/lib/payments/provider-customer-saved-method-consent"
import { prepareProviderCustomerSavedMethodCheckout } from "@/lib/payments/provider-customer-saved-method"
import {
  applySpecialOfferCheckoutToFlow,
  attachSpecialOfferRedemptionToPayment,
  prepareSpecialOfferBookingCheckout,
  readSpecialOfferCheckoutToken,
  releaseSpecialOfferReservation,
  reserveSpecialOfferForBookingCheckout,
  specialOfferErrorResponse,
} from "@/lib/special-offers"
import { resolveCustomerPaymentAttemptKey } from "@/lib/payments/customer-payment-attempt"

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

function normalizePromotionAttemptId(value: unknown) {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  return /^[A-Za-z0-9_-]{8,100}$/.test(normalized) ? normalized : null
}

function normalizePaymentAttemptId(value: unknown) {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  return /^[A-Za-z0-9_-]{8,100}$/.test(normalized) ? normalized : null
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

/**
 * One-class-a-day passes ("unlimited for N days" offers) pay for one place per class day. The
 * existing credits a checkout would use are checked here, before any payment starts, so the
 * settlement after a payment never has to refuse a place.
 */
async function refuseOneClassADayConflict(
  seats: ReadonlyArray<{ classSessionId: string; creditFunding: string; existingCreditGrantId?: string | null }>
) {
  const block = await findOneClassADayConflict(
    db,
    seats
      .filter((seat) => seat.creditFunding === "EXISTING")
      .map((seat) => ({ classSessionId: seat.classSessionId, grantId: seat.existingCreditGrantId }))
  )
  if (block) throw new OneClassADayError(block)
}

// POST - Create payment setup for booking flow.
// - single/pack: PaymentIntent
// - recurring: normal PaymentIntent + saved card for internal membership rebilling
const CLIENT_SIGN_IN_REQUIRED_MESSAGE = "Please sign in to finish booking."

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  let promotionRedemptionId: string | null = null
  let specialOfferRedemptionId: string | null = null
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
    } = body
    const promotionCode = normalizePromotionCode(body?.promotionCode)
    const promotionAttemptId = normalizePromotionAttemptId(body?.promotionAttemptId)
    // Special offer links (/{subdomain}/offer/{token}) sell only the studio's offer.
    const specialOfferToken = readSpecialOfferCheckoutToken(body)
    const paymentAttemptId = normalizePaymentAttemptId(body?.paymentAttemptId)
    const customerSavedMethodConsentRequested =
      body?.customerSavedMethodConsent !== undefined &&
      body?.customerSavedMethodConsent !== null
    const presentedCurrency =
      typeof body?.currency === "string" && body.currency.trim()
        ? normalizeCurrencyCode(body.currency)
        : null
    if (promotionCode && !promotionAttemptId) {
      return NextResponse.json({ error: "Apply the discount code again before paying." }, { status: 400 })
    }
    if (promotionCode && rawUseCredit === true) {
      return NextResponse.json(
        { error: "Discount codes cannot be combined with class credits. Turn off class credits and apply the code again." },
        { status: 400 }
      )
    }
    if (
      customerSavedMethodConsentRequested &&
      !isProviderCustomerSavedMethodConsentRequest(
        body?.customerSavedMethodConsent
      )
    ) {
      return NextResponse.json(
        { error: "Accept the save-payment-method option again before continuing" },
        { status: 400 }
      )
    }
    if (
      body.futureMembershipPlanId !== undefined &&
      body.futureMembershipPlanId !== null &&
      typeof body.futureMembershipPlanId !== "string"
    ) {
      return NextResponse.json({ error: "Invalid future membership selection" }, { status: 400 })
    }
    if (
      typeof body.futureMembershipPlanId === "string" &&
      body.futureMembershipPlanId.trim()
    ) {
      return NextResponse.json(
        {
          error:
            "Next membership credits cannot be combined with card payment. Select fewer classes and book them separately.",
        },
        { status: 400 }
      )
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

    // Every checkout belongs to a signed-in member (November 2026). Before, a request with no
    // sign-in was matched to an existing member by the typed email alone, which showed that
    // member's saved cards and let anyone pay with them. The booking page, the embed and the apps
    // (through /api/mobile/schedule/book-seats) always send the member's sign-in; a brand-new
    // customer signs up first. The payment is bound to that exact member, never to browser-typed email.
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded) {
      return NextResponse.json(
        { error: CLIENT_SIGN_IN_REQUIRED_MESSAGE, code: "CLIENT_SESSION_REQUIRED" },
        { status: 401 }
      )
    }
    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid client session" }, { status: 401 })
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
    // The email-only guest checkout can only pay by card. Using a customer's credits, choosing which
    // balance pays or adding a place to their booking needs that customer signed in.
    if (!decoded && (rawUseCredit === true || body?.creditGrantId || body?.addPerson === true)) {
      return NextResponse.json(
        { error: "Please sign in to use your class credits or change your booking.", code: "CLIENT_SESSION_REQUIRED" },
        { status: 401 }
      )
    }
    const bookingFeatures = await loadBookingPageFeatures(studio.id)
    const extraPlaceRequest = parseExtraPlaceRequest(body)
    const chosenCreditGrantId = bookingFeatures.chooseCredits
      ? normalizeCreditGrantChoice(body?.creditGrantId)
      : null
    const windowOpenedByBookingLink = classBookingLinkOpensWindow({
      studioId: studio.id,
      classSessionIds,
      code: body?.bookingLinkCode,
    })
    // Event rules are checked before any payment set-up, and again below once the booking type
    // has its default (see eventRuleError).
    const requestedEventRuleError = eventBookingRuleError({
      events: orderedClassSessions.map((session) => classEventSettingsFromConfig(session.classType.bookingFlowConfig)),
      request: {
        bookingType: typeof rawBookingType === "string" ? rawBookingType : "single",
        useCredit: rawUseCredit === true,
        creditGrantId: body?.creditGrantId,
        futureMembershipPlanId: body?.futureMembershipPlanId,
        addPerson: body?.addPerson === true,
      },
    })
    if (requestedEventRuleError) {
      return NextResponse.json({ error: requestedEventRuleError, code: "EVENT_RULES" }, { status: 400 })
    }

    const client = await db.client.findFirst({
      where: {
        id: decoded.clientId,
        studioId: studio.id,
      },
    })

    if (!client) {
      return NextResponse.json({ error: "Client session no longer exists" }, { status: 401 })
    }
    if (client.email.trim().toLowerCase() !== clientEmail.trim().toLowerCase()) {
      return NextResponse.json(
        {
          error: "Your signed-in account changed. Refresh checkout and try again.",
          code: "CLIENT_IDENTITY_CHANGED",
        },
        { status: 409 }
      )
    }

    const providerEnvironment = paymentProviderRuntimeEnvironment()
    const locationAccountCurrency = locationPaymentAccountCurrency(studio.stripeAccounts, classSession.location.id)
    const requestedCurrency = normalizeCurrencyCode(
      locationAccountCurrency ||
        inferLocationCurrency(classSession.location, studio.stripeCurrency || "usd")
    )
    if (presentedCurrency && presentedCurrency !== requestedCurrency) {
      return NextResponse.json(
        {
          error:
            "The displayed price currency changed before checkout. Refresh the booking page before paying.",
          code: "PAYMENT_PRICE_CURRENCY_CHANGED",
        },
        { status: 409 }
      )
    }
    // The mere presence of an exact provider-neutral route means the studio
    // has opted this location/currency into the new layer. An inactive or
    // broken configured route must fail closed and must never fall through to
    // a different Stripe account.
    const configuredGenericRoutes = await db.paymentRoute.findMany({
        where: {
          studioId: studio.id,
          locationId: classSession.location.id,
          locationScopeKey: paymentLocationScopeKey(classSession.location.id),
          purpose: "ON_SESSION",
          environment: providerEnvironment,
        },
        select: {
          id: true,
          currency: true,
          status: true,
          effectiveFrom: true,
          effectiveUntil: true,
        },
        orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      })
    const emergencyBackupRequested =
      isBackupStripeRequestedForStudio(studio)
    const genericRouteConfigured =
      configuredGenericRoutes.length > 0 && !emergencyBackupRequested
    if (
      !genericRouteConfigured &&
      !emergencyBackupRequested &&
      !legacyStudioStripeInfrastructureEnabled()
    ) {
      return NextResponse.json(
        {
          error:
            "This location has no active payment processor. Ask the studio to finish payment setup.",
          code: "PROVIDER_ROUTE_PURPOSE_MISSING",
        },
        { status: 409 }
      )
    }
    if (genericRouteConfigured) {
      const routeNow = new Date()
      const effectiveRoutes = configuredGenericRoutes.filter(
        (route) =>
          route.status === "ACTIVE" &&
          (!route.effectiveFrom || route.effectiveFrom <= routeNow) &&
          (!route.effectiveUntil || route.effectiveUntil > routeNow)
      )
      const currencyRoutes = effectiveRoutes.length > 0
        ? effectiveRoutes
        : configuredGenericRoutes.slice(0, 1)
      const configuredCurrencies = Array.from(
        new Set(currencyRoutes.map((route) => normalizeCurrencyCode(route.currency)))
      )
      if (!configuredCurrencies.includes(requestedCurrency)) {
        return NextResponse.json(
          {
            error:
              `No payment route matches the authoritative ${requestedCurrency.toUpperCase()} booking price. The studio must correct the location route before taking payment.`,
            code: "PAYMENT_ROUTE_CURRENCY_MISMATCH",
          },
          { status: 409 }
        )
      }
    }
    // A one-off-only processor (no renewal route) sells memberships one paid
    // period at a time and auto-renew packs as ordinary packs.
    const providerRenewsPayments = genericRouteConfigured
      ? await paymentRouteRenewalsConfigured({
          studioId: studio.id,
          locationId: classSession.location.id,
          currency: requestedCurrency,
          environment: providerEnvironment,
        })
      : true
    const paymentRoute = genericRouteConfigured
      ? null
      : resolveStripePaymentRoute(studio, {
          locationId: classSession.location.id,
          currency: studio.stripeCurrency,
        })
    if (paymentRoute) {
      try {
        await verifyStripePaymentRouteCanCharge(paymentRoute)
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "This studio has not set up payments yet" },
          { status: 400 }
        )
      }
    }

    const specialOfferCheckout = specialOfferToken
      ? await prepareSpecialOfferBookingCheckout({
          token: specialOfferToken,
          studio,
          signedInClientId: decoded?.clientId,
          classSession,
          currency: requestedCurrency,
          totalBookedSeats,
          hasWaitlistClaim: Boolean(waitlistClaimId),
          hasPromotionCode: Boolean(promotionCode),
        })
      : null
    const bookingFlow = applySpecialOfferCheckoutToFlow(resolveClassBookingFlowForLocation({
      studioConfig: studio.appConfig?.bookingFlowConfig,
      classOverride: classSession.classType.bookingFlowConfig,
      locationId: classSession.location.id,
      locationName: classSession.location.name,
    }), specialOfferCheckout)
    const bookingType = normalizeRequestedBookingType(rawBookingType, bookingFlow.defaultMode)
    // Events: their own drop-in price only (several places and discount codes are fine); class
    // credits only when the event allows them.
    const sessionEvents = orderedClassSessions.map((session) => classEventSettingsFromConfig(session.classType.bookingFlowConfig))
    const eventRuleError = eventBookingRuleError({
      events: sessionEvents,
      request: {
        bookingType,
        useCredit: rawUseCredit === true,
        creditGrantId: body?.creditGrantId,
        futureMembershipPlanId: body?.futureMembershipPlanId,
        addPerson: body?.addPerson === true,
      },
    })
    if (eventRuleError) {
      return NextResponse.json({ error: eventRuleError, code: "EVENT_RULES" }, { status: 400 })
    }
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
      providerRenewsPayments &&
      (bookingType === "pack" && "autoRenewEnabled" in bookingOffer
        ? bookingOffer.autoRenewEnabled && rawAutoRenew === true
        : bookingType === "pack"
          ? bookingFlow.autoRenewPackEnabled && rawAutoRenew === true
          : false)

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
    // A valid waitlist claim for this exact class (for example one joined through an event link)
    // can be paid for even when the class is further ahead than the normal booking window.
    const waitlistClaimOpensWindow =
      Boolean(client && waitlistClaimId) &&
      !isMultiSessionCheckout &&
      Boolean(
        await getValidWaitlistClaim(db, {
          waitlistId: String(waitlistClaimId),
          clientId: client!.id,
          studioId: studio.id,
          classSessionId: classSession.id,
        })
      )
    if (!windowOpenedByBookingLink && !waitlistClaimOpensWindow && !skipsBookingWindow(sessionEvents) && orderedClassSessions.some((session) => !isInstantWithinAdvanceBookingWindow({
      instant: session.startTime,
      timeZone: bookingWindowTimeZone,
      maxAdvanceBookingDays,
      bookingStartDate,
    }))) {
      return NextResponse.json({ error: "This class is outside the studio booking window" }, { status: 400 })
    }

    const waiverBlock = await waiverBlockForBooking({ studioId: studio.id, clientId: client.id })
    if (waiverBlock) {
      return NextResponse.json(waiverBlock, { status: 409 })
    }

    const existingBooking = await db.booking.findFirst({
      where: {
        clientId: client.id,
        classSessionId: { in: classSessionIds },
        status: { in: ["CONFIRMED", "PENDING"] },
      },
      select: { id: true },
    })

    // "Add a person": one extra single-class place for a customer who is already booked. Payment
    // completion checks the place again and numbers it after their existing places.
    let additionalPlace: { guestName: string | null } | null = null
    if (extraPlaceRequest) {
      if (bookingType !== "single") {
        return NextResponse.json({ error: "An extra place is booked as a single class" }, { status: 400 })
      }
      const extraPlaceDecision = decideExtraPlace({
        enabled: bookingFeatures.addPersonLater,
        classSessionIds,
        totalSeats: totalBookedSeats,
        existingSeatNumbers: await loadClientPlacesInClass(db, {
          clientId: client.id,
          classSessionId: classSession.id,
        }),
        guestName: extraPlaceRequest.guestName,
      })
      if (!extraPlaceDecision.ok) {
        return NextResponse.json({ error: extraPlaceDecision.error }, { status: 400 })
      }
      additionalPlace = { guestName: extraPlaceRequest.guestName }
    } else if (existingBooking && waitlistClaimId && bookingFeatures.addPersonLater && bookingType === "single") {
      additionalPlace = { guestName: null }
    }

    if (existingBooking && !waitlistClaimId && !additionalPlace && (body.preventDuplicateBooking === true || isMultiSessionCheckout || seatQuantity === 1)) {
      return NextResponse.json({ error: "You have already booked one of these classes" }, { status: 400 })
    }

    // A class switched to "new customers only" (off for every class unless a studio turns it on).
    const newCustomersOnlyError = await newCustomersOnlyRuleError(db, {
      studioId: studio.id,
      clientId: client.id,
      classes: orderedClassSessions.map((session) => ({ classSessionId: session.id, classType: session.classType })),
    })
    if (newCustomersOnlyError) {
      return NextResponse.json({ error: newCustomersOnlyError, code: CLASS_NEW_CUSTOMERS_ONLY_CODE }, { status: 400 })
    }

    if (bookingType === "intro") {
      const introRule = getIntroOfferEligibility(studio.appConfig?.bookingFlowConfig)
      if (!(await isClientIntroEligible(db, { studioId: studio.id, clientId: client.id, rule: introRule }))) {
        return NextResponse.json({ error: introIneligibleMessage(introRule) }, { status: 400 })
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

    const runtime = paymentRoute ? getStripeRuntimeForRoute(paymentRoute) : null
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
    const savedCard = runtime && stripeCustomerId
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

    const currency = normalizeCurrencyCode(paymentRoute?.currency || requestedCurrency)
    const reservePromotion = async (subtotalMinor: number) => {
      if (!promotionCode || !promotionAttemptId) return null
      const reservationKey = `booking-promo:${studio.id}:${client.id}:${promotionAttemptId}`
      await releaseClientOpenCheckoutsForPromotion({
        studioId: studio.id,
        clientId: client.id,
        code: promotionCode,
        reservationKey,
      })
      const reservation = await reservePromotionForCheckout({
        code: promotionCode,
        reservationKey,
        studioId: studio.id,
        clientId: client.id,
        bookingType: promotionPurchaseTypeFromBookingType(bookingType),
        locationId: classSession.location.id,
        classTypeId: classSession.classType.id,
        currency,
        subtotalMinor,
        metadata: {
          checkout: "booking",
          offerId: bookingOffer.id,
          classSessionIds,
        },
      })
      promotionRedemptionId = reservation.redemptionId
      return reservation
    }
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
    const existingCreditSnapshot =
      !decoded || !creditsMayPayFor(sessionEvents) || (bookingType === "single" && rawUseCredit !== true)
        ? { balance: 0, grantIds: [] as Array<string | null> }
        : await db.$transaction((tx) =>
            resolveExistingCreditFundingSnapshot(tx, {
              studio,
              studioId: studio.id,
              clientId: client.id,
              locationId: classSession.location.id,
              maxCredits: singleSeatPrices.length,
              preferredGrantId: chosenCreditGrantId,
            })
          ).catch((error) => {
            if (error instanceof ChosenCreditGrantUnavailableError) return error
            throw error
          })
    if (existingCreditSnapshot instanceof ChosenCreditGrantUnavailableError) {
      return NextResponse.json({ error: existingCreditSnapshot.message }, { status: 400 })
    }
    const existingCreditBalance = existingCreditSnapshot.balance
    const existingCreditGrantIds = existingCreditSnapshot.grantIds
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
          status: {
            in: [
              "active",
              "pending_payment",
              "payment_method_required",
              "authentication_required",
              "paused",
              "manual_review",
              "ending",
            ],
          },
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
      const recurringDescription = `${creditsPerInterval} class credit${
        creditsPerInterval === 1 ? "" : "s"
      } every ${bookingOffer.intervalCount} ${bookingOffer.billingInterval}${
        bookingOffer.intervalCount === 1 ? "" : "s"
      }.`
      const existingCreditsApplied = existingCreditsAppliedFor(creditsPerInterval)
      const recurringTotalAmount = recurringBaseAmount + extraDropInAmountAfterExistingCredits(creditsPerInterval)
      const recurringSubtotalMinor = toMinorCurrencyAmount(recurringTotalAmount, currency)
      const promotion = await reservePromotion(recurringSubtotalMinor)
      const recurringAmountMinor = promotion?.finalAmountMinor ?? recurringSubtotalMinor
      const recurringBaseAmountMinor = toMinorCurrencyAmount(recurringBaseAmount, currency)
      const cashAllocationDiscountMinor = promotion
        ? Math.max(0, promotion.discountAmountMinor - recurringBaseAmountMinor)
        : 0
      const baseBookingCashAllocations = buildBookingCashAllocations({
        seats: bookingSeatPrices,
        creditFundedSeatCount: creditsPerInterval + existingCreditsApplied,
        currency,
      })
      const bookingCashAllocations = cashAllocationDiscountMinor > 0
        ? applyDiscountToBookingCashAllocations(baseBookingCashAllocations, cashAllocationDiscountMinor)
        : baseBookingCashAllocations
      const bookingSettlementPlan = buildBookingSettlementPlan({
        studioId: studio.id,
        clientId: client.id,
        locationId: classSession.location.id,
        currency,
        paymentAmountMinor: recurringAmountMinor,
        bookingType: "recurring",
        ...(promotion
          ? {
              pricing: {
                subtotalMinor: recurringSubtotalMinor,
                discountAmountMinor: promotion.discountAmountMinor,
                promotionRedemptionId: promotion.redemptionId,
                promotionCode: promotion.code,
                promotionName: promotion.name,
              },
            }
          : {}),
        seats: bookingCashAllocations.map((allocation, index) => ({
          classSessionId: allocation.classSessionId,
          seatNumber: allocation.seatNumber,
          cashAmountMinor: allocation.amountMinor,
          creditFunding:
            index < creditsPerInterval
              ? ("PURCHASED" as const)
              : index < creditsPerInterval + existingCreditsApplied
                ? ("EXISTING" as const)
                : ("NONE" as const),
          existingCreditGrantId:
            index >= creditsPerInterval &&
            index < creditsPerInterval + existingCreditsApplied
              ? existingCreditGrantIds[index - creditsPerInterval] || null
              : null,
        })),
        waitlistClaimId: validWaitlistClaimId,
        introEligibilityRequired: false,
        benefit: {
          kind: "MEMBERSHIP",
          title: recurringLabel,
          creditsPurchased: creditsPerInterval,
          startsAt: intervalStart.toISOString(),
          expiresAt: intervalEnd.toISOString(),
          amountPaidMajor: toMajorCurrencyAmount(
            Math.max(0, recurringBaseAmountMinor - (promotion?.discountAmountMinor || 0)),
            currency
          ),
        },
        renewal: {
          kind: "MEMBERSHIP",
          title: recurringLabel,
          description: recurringDescription,
          pricePerCycleMajor: recurringBaseAmount,
          billingInterval: bookingOffer.billingInterval,
          billingIntervalCount: bookingOffer.intervalCount,
          creditsPerInterval,
          currentIntervalStart: intervalStart.toISOString(),
          currentIntervalEnd: intervalEnd.toISOString(),
          nextChargeAt: intervalEnd.toISOString(),
        },
      })
      const bookingSettlementPlanHash = hashBookingSettlementPlan(bookingSettlementPlan)
      await refuseOneClassADayConflict(bookingSettlementPlan.seats)
      if (genericRouteConfigured) {
        if (!paymentAttemptId) {
          return NextResponse.json(
            {
              error: "Refresh checkout and try again.",
              code: "PAYMENT_ATTEMPT_ID_REQUIRED",
            },
            { status: 400 }
          )
        }
        const configuredBaseUrl = process.env.PAYMENT_CHECKOUT_BASE_URL?.trim()
        if (!configuredBaseUrl) {
          throw new Error("Provider checkout base URL is not configured")
        }
        const consent = providerRenewsPayments ? createProviderRecurringConsentEvidence({
          request: body?.recurringConsent,
          checkoutBaseUrl: configuredBaseUrl,
          source: body?.returnSource === "embed" ? "web_embed" : "web_booking",
          evidence: {
            bookingType: "recurring",
            offerId: bookingOffer.id,
            locationId: classSession.location.id,
            currency,
            amountMinor: recurringAmountMinor,
            billingInterval: bookingOffer.billingInterval,
            billingIntervalCount: bookingOffer.intervalCount,
            bookingSettlementPlanHash,
          },
        }) : null
        const recurringCustomer = providerRenewsPayments ? await prepareProviderRecurringCheckoutCustomer({
          studioId: studio.id,
          client: {
            id: client.id,
            email: client.email,
            firstName: client.firstName,
            lastName: client.lastName,
            phone: client.phone,
          },
          locationId: classSession.location.id,
          currency,
          presentationPreference:
            body?.checkoutPresentation === "EMBEDDED_WEB"
              ? "EMBEDDED_WEB"
              : "HOSTED_REDIRECT",
        }) : null
        // The slim embed account page has no renewal set-up step, so a purchase
        // that still needs one returns to the full account page.
        const accountUrl = new URL(
          `/${encodeURIComponent(subdomain)}/${
            body?.returnSource === "embed" && !recurringCustomer?.requiresPostPaymentSetup
              ? "embed/account"
              : "account"
          }`,
          configuredBaseUrl
        )
        accountUrl.searchParams.set("payment_return", "booking")
        accountUrl.searchParams.set("tab", "subscriptions")
        if (recurringCustomer?.requiresPostPaymentSetup) {
          accountUrl.searchParams.set("recurring_setup", "required")
        }
        const checkoutRequestFingerprint = {
          version: 1,
          studioId: studio.id,
          clientId: client.id,
          locationId: classSession.location.id,
          amountMinor: recurringAmountMinor,
          currency,
          bookingSettlementPlanHash,
          paymentAttemptId,
          recurringConsentVersion: consent?.version ?? null,
          recurringConsentTermsHash: consent?.termsTextHash ?? null,
        }
        const checkoutOperationKey = await resolveCustomerPaymentAttemptKey({
          studioId: studio.id,
          baseKey: `booking:${studio.id}:${client.id}:${paymentAttemptId}`,
          // A discount or offer hold may still be tied to a closed checkout.
          moveOnFromClosed: !promotionRedemptionId && !specialOfferRedemptionId,
        })
        const checkoutResult = await getProviderCheckoutService().start({
          studioId: studio.id,
          clientId: client.id,
          locationId: classSession.location.id,
          amountMinor: recurringAmountMinor,
          currency,
          description: `${classSession.classType.name} - ${recurringLabel}`,
          purpose: "BOOKING",
          origin: "BOOKING",
          collectionMethod: "ONLINE",
          operationKey: checkoutOperationKey,
          metadata: {
            bookingSettlementPlanHash,
            classSessionId: classSession.id,
            locationId: classSession.location.id,
            bookingType: "recurring",
            ...(consent
              ? {
                  recurringConsentVersion: String(consent.version),
                  recurringConsentTermsHash: consent.termsTextHash,
                }
              : {}),
          },
          requestFingerprintPayload: checkoutRequestFingerprint,
          clientReturnUrl: accountUrl.toString(),
          clientCancelUrl: accountUrl.toString(),
          environment: providerEnvironment,
          presentationPreference:
            body?.checkoutPresentation === "EMBEDDED_WEB"
              ? "EMBEDDED_WEB"
              : "HOSTED_REDIRECT",
          savePaymentMethod:
            recurringCustomer?.checkoutCanSavePaymentMethod ?? false,
          storedCredentialUsage:
            recurringCustomer?.checkoutCanSavePaymentMethod
              ? "RECURRING"
              : undefined,
          expectedProviderAccountId:
            recurringCustomer?.route.providerAccountId,
          providerCustomerId: recurringCustomer?.externalCustomerId,
          localMetadata: {
            version: 1,
            subdomain,
            trackingCode: attributedTrackingCode,
            bookingSettlementPlanHash,
            ...(consent
              ? {
                  recurringConsent: {
                    version: consent.version,
                    source: consent.source,
                    termsTextHash: consent.termsTextHash,
                    termsUrl: consent.termsUrl,
                    consentedAt: consent.consentedAt.toISOString(),
                    evidence: consent.evidence,
                  },
                }
              : {}),
            recurringAcquisition: recurringCustomer
              ? {
                  version: 1,
                  checkoutCanSavePaymentMethod:
                    recurringCustomer.checkoutCanSavePaymentMethod,
                  requiresPostPaymentSetup:
                    recurringCustomer.requiresPostPaymentSetup,
                  setupRouteId: recurringCustomer.setupRoute.routeId,
                }
              : ONE_PAID_PERIOD_RECURRING_ACQUISITION,
          },
          paymentData: {
            subtotalAmountMinor: recurringSubtotalMinor,
            discountAmountMinor: promotion?.discountAmountMinor || 0,
            bookingCashAllocations:
              bookingCashAllocations as Prisma.InputJsonValue,
            bookingSettlementPlan:
              bookingSettlementPlan as Prisma.InputJsonValue,
            bookingSettlementPlanHash,
            promotionRedemptionId: promotion?.redemptionId || null,
            initialProviderCustomerRefId:
              recurringCustomer?.providerCustomerRefId,
          },
        })
        return NextResponse.json({
          checkout: checkoutResult.checkout,
          paymentId: checkoutResult.paymentId,
          amount: recurringAmountMinor,
          currency,
          bookingType: "recurring",
          offerId: bookingOffer.id,
          creditsPurchased: creditsPerInterval,
          quantity: seatQuantity,
          autoRenew: providerRenewsPayments,
        })
      }

      if (!stripe || !runtime || !stripeCustomerId || !paymentRoute) {
        throw new Error("Legacy recurring checkout route is unavailable")
      }
      const paymentIntent = await stripe.paymentIntents.create(
        {
          amount: recurringAmountMinor,
          currency,
          customer: stripeCustomerId,
          automatic_payment_methods: {
            enabled: true,
            allow_redirects: "always",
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
            bookingSettlementPlanVersion: String(bookingSettlementPlan.version),
            bookingSettlementPlanHash,
            promotionRedemptionId: promotion?.redemptionId || "",
            promotionCode: promotion?.code || "",
            subtotalMinor: String(recurringSubtotalMinor),
            discountAmountMinor: String(promotion?.discountAmountMinor || 0),
            ...getStripeMetadata(paymentRoute.processor),
            ...(attributedTrackingCode ? { trackingCode: attributedTrackingCode } : {}),
          },
        },
        getStripeRequestOptions(runtime)
      )

      const payment = await db.$transaction(async (tx) => {
        const createdPayment = await tx.payment.create({
          data: {
          amount: recurringAmountMinor,
          subtotalAmount: recurringSubtotalMinor,
          discountAmount: promotion?.discountAmountMinor || 0,
          currency,
          status: "PENDING",
          stripePaymentIntentId: paymentIntent.id,
          stripeConnectedAccountId: paymentRoute.accountScopeId,
          stripeProcessor: paymentRoute.processor,
          description: `${classSession.classType.name} - ${recurringLabel}`,
          bookingCashAllocations,
          bookingSettlementPlan,
          bookingSettlementPlanHash,
          studioId: studio.id,
          clientId: client.id,
          },
        })
        if (promotion) {
          const attached = await tx.promotionRedemption.updateMany({
            where: {
              id: promotion.redemptionId,
              studioId: studio.id,
              clientId: client.id,
              status: "RESERVED",
              paymentId: null,
            },
            data: { paymentId: createdPayment.id },
          })
          if (attached.count !== 1) throw new Error("Discount reservation could not be attached to payment")
        }
        return createdPayment
      })

      return NextResponse.json({
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        paymentId: payment.id,
        connectedAccountId: runtime.connectedAccountId,
        publishableKey: runtime.publishableKey,
        amount: recurringAmountMinor,
        currency,
        savedCard,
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
    const subtotalMinor = toMinorCurrencyAmount(totalAmount, currency)
    if (subtotalMinor <= 0) {
      return NextResponse.json(
        { error: "No payment is required for this booking. Please confirm with credits instead." },
        { status: 400 }
      )
    }
    const promotion = await reservePromotion(subtotalMinor)
    const specialOfferReservation = specialOfferCheckout
      ? await reserveSpecialOfferForBookingCheckout(specialOfferCheckout, {
          studioId: studio.id,
          clientId: client.id,
          paymentAttemptId,
          amountMinor: subtotalMinor,
          currency,
          locationId: classSession.location.id,
          classSessionIds,
        })
      : null
    specialOfferRedemptionId = specialOfferReservation?.redemptionId ?? null
    const amountMinor = promotion?.finalAmountMinor ?? subtotalMinor
    const baseTotalAmountMinor = toMinorCurrencyAmount(baseTotalAmount, currency)
    const cashAllocationDiscountMinor = promotion
      ? bookingType === "single"
        ? promotion.discountAmountMinor
        : Math.max(0, promotion.discountAmountMinor - baseTotalAmountMinor)
      : 0
    const baseBookingCashAllocations = buildBookingCashAllocations({
      seats: bookingSeatPrices,
      creditFundedSeatCount:
        bookingType === "single"
          ? existingCreditsApplied
          : creditsPurchased + existingCreditsApplied,
      currency,
    })
    const bookingCashAllocations = cashAllocationDiscountMinor > 0
      ? applyDiscountToBookingCashAllocations(baseBookingCashAllocations, cashAllocationDiscountMinor)
      : baseBookingCashAllocations
    const benefitStartsAt = new Date()
    const benefitExpiresAt =
      (bookingType === "pack" || bookingType === "intro") &&
      "expiresAfterDays" in bookingOffer &&
      bookingOffer.expiresAfterDays
        ? new Date(
            benefitStartsAt.getTime() +
              bookingOffer.expiresAfterDays * 24 * 60 * 60 * 1000
          )
        : null
    const bookingSettlementPlan = buildBookingSettlementPlan({
      studioId: studio.id,
      clientId: client.id,
      locationId: classSession.location.id,
      currency,
      paymentAmountMinor: amountMinor,
      bookingType,
      ...(promotion
        ? {
            pricing: {
              subtotalMinor,
              discountAmountMinor: promotion.discountAmountMinor,
              promotionRedemptionId: promotion.redemptionId,
              promotionCode: promotion.code,
              promotionName: promotion.name,
            },
          }
        : {}),
      seats: bookingCashAllocations.map((allocation, index) => ({
        classSessionId: allocation.classSessionId,
        seatNumber: allocation.seatNumber,
        cashAmountMinor: allocation.amountMinor,
        creditFunding:
          bookingType === "single"
            ? index < existingCreditsApplied
              ? ("EXISTING" as const)
              : ("NONE" as const)
            : index < creditsPurchased
              ? ("PURCHASED" as const)
              : index < creditsPurchased + existingCreditsApplied
                ? ("EXISTING" as const)
                : ("NONE" as const),
        existingCreditGrantId:
          bookingType === "single"
            ? index < existingCreditsApplied
              ? existingCreditGrantIds[index] || null
              : null
            : index >= creditsPurchased &&
                index < creditsPurchased + existingCreditsApplied
              ? existingCreditGrantIds[index - creditsPurchased] || null
              : null,
      })),
      waitlistClaimId: validWaitlistClaimId,
      introEligibilityRequired: bookingType === "intro",
      ...(additionalPlace ? { additionalPlace } : {}),
      benefit:
        bookingType === "single"
          ? null
          : {
              kind: "PACK",
              title: bookingOffer.label,
              creditsPurchased,
              startsAt: benefitStartsAt.toISOString(),
              expiresAt: benefitExpiresAt?.toISOString() || null,
              amountPaidMajor: toMajorCurrencyAmount(
                Math.max(0, baseTotalAmountMinor - (promotion?.discountAmountMinor || 0)),
                currency
              ),
            },
      renewal:
        bookingType === "pack" && autoRenew
          ? {
              kind: "PACK",
              creditsPerRenewal: creditsPurchased,
              pricePerCycleMajor: baseTotalAmount,
              expiresAfterDays:
                "expiresAfterDays" in bookingOffer && bookingOffer.expiresAfterDays
                  ? bookingOffer.expiresAfterDays
                  : null,
            }
          : null,
    })
    const bookingSettlementPlanHash = hashBookingSettlementPlan(bookingSettlementPlan)
    await refuseOneClassADayConflict(bookingSettlementPlan.seats)

    if (genericRouteConfigured) {
      if (!paymentAttemptId) {
        return NextResponse.json(
          {
            error: "Refresh checkout and try again.",
            code: "PAYMENT_ATTEMPT_ID_REQUIRED",
          },
          { status: 400 }
        )
      }
      const configuredBaseUrl = process.env.PAYMENT_CHECKOUT_BASE_URL?.trim()
      if (!configuredBaseUrl) {
        throw new Error("Provider checkout base URL is not configured")
      }
      if (
        customerSavedMethodConsentRequested &&
        autoRenew
      ) {
        return NextResponse.json(
          {
            error:
              "This purchase already uses the separate recurring-payment authorisation",
          },
          { status: 400 }
        )
      }
      if (customerSavedMethodConsentRequested && !decoded) {
        return NextResponse.json(
          { error: "Please sign in before saving a payment method" },
          { status: 401 }
        )
      }
      const customerSavedMethodConsent = customerSavedMethodConsentRequested
        ? createProviderCustomerSavedMethodConsentEvidence({
            request: body?.customerSavedMethodConsent,
            checkoutBaseUrl: configuredBaseUrl,
            source:
              body?.returnSource === "embed" ? "web_embed" : "web_booking",
            evidence: {
              purchaseKind: "booking",
              bookingType,
              offerId: bookingOffer.id,
              locationId: classSession.location.id,
              currency,
              amountMinor,
              bookingSettlementPlanHash,
            },
          })
        : null
      const customerSavedMethods =
        !autoRenew && decoded
          ? await prepareProviderCustomerSavedMethodCheckout({
              studioId: studio.id,
              client: {
                id: client.id,
                email: client.email,
                firstName: client.firstName,
                lastName: client.lastName,
                phone: client.phone,
              },
              locationId: classSession.location.id,
              currency,
              saveRequested: Boolean(customerSavedMethodConsent),
            })
          : null
      const recurringSetup = autoRenew
        ? {
            consent: createProviderRecurringConsentEvidence({
              request: body?.recurringConsent,
              checkoutBaseUrl: configuredBaseUrl,
              source:
                body?.returnSource === "embed" ? "web_embed" : "web_booking",
              evidence: {
                bookingType: "pack",
                offerId: bookingOffer.id,
                locationId: classSession.location.id,
                currency,
                amountMinor,
                creditsPerRenewal: creditsPurchased,
                bookingSettlementPlanHash,
              },
            }),
            customer: await prepareProviderRecurringCheckoutCustomer({
              studioId: studio.id,
              client: {
                id: client.id,
                email: client.email,
                firstName: client.firstName,
                lastName: client.lastName,
                phone: client.phone,
              },
              locationId: classSession.location.id,
              currency,
              presentationPreference:
                body?.checkoutPresentation === "EMBEDDED_WEB"
                  ? "EMBEDDED_WEB"
                  : "HOSTED_REDIRECT",
            }),
          }
        : null
      const accountUrl = new URL(
        `/${encodeURIComponent(subdomain)}/${
          body?.returnSource === "embed" && !recurringSetup?.customer.requiresPostPaymentSetup
            ? "embed/account"
            : "account"
        }`,
        configuredBaseUrl
      )
      accountUrl.searchParams.set("payment_return", "booking")
      if (recurringSetup) {
        accountUrl.searchParams.set("tab", "subscriptions")
        if (recurringSetup.customer.requiresPostPaymentSetup) {
          accountUrl.searchParams.set("recurring_setup", "required")
        }
      }
      const checkoutRequestFingerprint = {
        version: 1,
        studioId: studio.id,
        clientId: client.id,
        locationId: classSession.location.id,
        amountMinor,
        currency,
        bookingSettlementPlanHash,
        paymentAttemptId,
        recurringConsentVersion: recurringSetup?.consent.version || null,
        recurringConsentTermsHash:
          recurringSetup?.consent.termsTextHash || null,
        customerSavedMethodConsentVersion:
          customerSavedMethodConsent?.version || null,
        customerSavedMethodConsentTermsHash:
          customerSavedMethodConsent?.termsTextHash || null,
      }
      const checkoutOperationKey = await resolveCustomerPaymentAttemptKey({
        studioId: studio.id,
        baseKey: `booking:${studio.id}:${client.id}:${paymentAttemptId}`,
        // A discount or offer hold may still be tied to a closed checkout.
        moveOnFromClosed: !promotionRedemptionId && !specialOfferRedemptionId,
      })
      const checkoutResult = await getProviderCheckoutService().start({
        studioId: studio.id,
        clientId: client.id,
        locationId: classSession.location.id,
        amountMinor,
        currency,
        description: `${classSession.classType.name} - ${bookingOffer.label}`,
        purpose: "BOOKING",
        origin: "BOOKING",
        collectionMethod: "ONLINE",
        operationKey: checkoutOperationKey,
        metadata: {
          bookingSettlementPlanHash,
          classSessionId: classSession.id,
          locationId: classSession.location.id,
          bookingType,
        },
        requestFingerprintPayload: checkoutRequestFingerprint,
        clientReturnUrl: accountUrl.toString(),
        clientCancelUrl: accountUrl.toString(),
        environment: providerEnvironment,
        presentationPreference:
          body?.checkoutPresentation === "EMBEDDED_WEB"
            ? "EMBEDDED_WEB"
            : "HOSTED_REDIRECT",
        savePaymentMethod:
          recurringSetup?.customer.checkoutCanSavePaymentMethod === true ||
          Boolean(customerSavedMethodConsent),
        savePaymentMethodFor: recurringSetup
          ? "MERCHANT"
          : customerSavedMethodConsent
            ? "CUSTOMER"
            : undefined,
        storedCredentialUsage:
          recurringSetup?.customer.checkoutCanSavePaymentMethod === true
            ? "RECURRING"
            : undefined,
        expectedProviderAccountId:
          recurringSetup?.customer.route.providerAccountId ||
          customerSavedMethods?.route.providerAccountId,
        providerCustomerId:
          recurringSetup?.customer.externalCustomerId ||
          customerSavedMethods?.externalCustomerId,
        customerSavedPaymentMethods:
          customerSavedMethods?.savedPaymentMethods || [],
        localMetadata: {
          version: 1,
          subdomain,
          trackingCode: attributedTrackingCode,
          bookingSettlementPlanHash,
          ...(recurringSetup
            ? {
                recurringConsent: {
                  version: recurringSetup.consent.version,
                  source: recurringSetup.consent.source,
                  termsTextHash: recurringSetup.consent.termsTextHash,
                  termsUrl: recurringSetup.consent.termsUrl,
                  consentedAt:
                    recurringSetup.consent.consentedAt.toISOString(),
                  evidence: recurringSetup.consent.evidence,
                },
                recurringAcquisition: {
                  version: 1,
                  checkoutCanSavePaymentMethod:
                    recurringSetup.customer.checkoutCanSavePaymentMethod,
                  requiresPostPaymentSetup:
                    recurringSetup.customer.requiresPostPaymentSetup,
                  setupRouteId: recurringSetup.customer.setupRoute.routeId,
                },
              }
            : {}),
          ...(customerSavedMethodConsent
            ? {
                customerSavedMethodConsent: {
                  version: customerSavedMethodConsent.version,
                  source: customerSavedMethodConsent.source,
                  termsTextHash: customerSavedMethodConsent.termsTextHash,
                  termsUrl: customerSavedMethodConsent.termsUrl,
                  consentedAt:
                    customerSavedMethodConsent.consentedAt.toISOString(),
                  evidence: customerSavedMethodConsent.evidence,
                },
              }
            : {}),
        },
        paymentData: {
          subtotalAmountMinor: subtotalMinor,
          discountAmountMinor: promotion?.discountAmountMinor || 0,
          bookingCashAllocations: bookingCashAllocations as Prisma.InputJsonValue,
          bookingSettlementPlan: bookingSettlementPlan as Prisma.InputJsonValue,
          bookingSettlementPlanHash,
          promotionRedemptionId: promotion?.redemptionId || null,
          initialProviderCustomerRefId:
            recurringSetup?.customer.providerCustomerRefId ||
            customerSavedMethods?.providerCustomerRefId,
        },
      })
      if (specialOfferRedemptionId) {
        await attachSpecialOfferRedemptionToPayment(db, {
          redemptionId: specialOfferRedemptionId,
          paymentId: checkoutResult.paymentId,
          studioId: studio.id,
          clientId: client.id,
        })
      }
      return NextResponse.json({
        checkout: checkoutResult.checkout,
        paymentId: checkoutResult.paymentId,
        amount: amountMinor,
        currency,
        bookingType,
        offerId: bookingOffer.id,
        creditsPurchased,
        quantity: seatQuantity,
        autoRenew,
      })
    }

    if (!stripe || !runtime || !stripeCustomerId || !paymentRoute) {
      throw new Error("Legacy Stripe checkout route is unavailable")
    }

    const paymentIntent = await stripe.paymentIntents.create(
      {
        amount: amountMinor,
        currency,
        customer: stripeCustomerId,
        automatic_payment_methods: {
          enabled: true,
          allow_redirects: "always",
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
          bookingSettlementPlanVersion: String(bookingSettlementPlan.version),
          bookingSettlementPlanHash,
          promotionRedemptionId: promotion?.redemptionId || "",
          promotionCode: promotion?.code || "",
          subtotalMinor: String(subtotalMinor),
          discountAmountMinor: String(promotion?.discountAmountMinor || 0),
          ...getStripeMetadata(paymentRoute.processor),
          ...(attributedTrackingCode ? { trackingCode: attributedTrackingCode } : {}),
        },
      },
      getStripeRequestOptions(runtime)
    )

    const payment = await db.$transaction(async (tx) => {
      const createdPayment = await tx.payment.create({
        data: {
        amount: amountMinor,
        subtotalAmount: subtotalMinor,
        discountAmount: promotion?.discountAmountMinor || 0,
        currency,
        status: "PENDING",
        stripePaymentIntentId: paymentIntent.id,
        stripeConnectedAccountId: paymentRoute.accountScopeId,
        stripeProcessor: paymentRoute.processor,
        description: `${classSession.classType.name} - ${bookingOffer.label}`,
        bookingCashAllocations,
        bookingSettlementPlan,
        bookingSettlementPlanHash,
        studioId: studio.id,
        clientId: client.id,
        },
      })
      if (promotion) {
        const attached = await tx.promotionRedemption.updateMany({
          where: {
            id: promotion.redemptionId,
            studioId: studio.id,
            clientId: client.id,
            status: "RESERVED",
            paymentId: null,
          },
          data: { paymentId: createdPayment.id },
        })
        if (attached.count !== 1) throw new Error("Discount reservation could not be attached to payment")
      }
      if (specialOfferRedemptionId) {
        await attachSpecialOfferRedemptionToPayment(tx, {
          redemptionId: specialOfferRedemptionId,
          paymentId: createdPayment.id,
          studioId: studio.id,
          clientId: client.id,
        })
      }
      return createdPayment
    })

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      connectedAccountId: runtime.connectedAccountId,
      publishableKey: runtime.publishableKey,
      amount: amountMinor,
      currency,
      savedCard,
      bookingType,
      offerId: bookingOffer.id,
      creditsPurchased,
      quantity: seatQuantity,
      autoRenew: bookingType === "pack" ? autoRenew : false,
    })
  } catch (error) {
    await releasePromotionReservation(promotionRedemptionId).catch((releaseError) => {
      console.error("Failed to release discount reservation:", releaseError)
    })
    await releaseSpecialOfferReservation(specialOfferRedemptionId).catch((releaseError) => {
      console.error("Failed to release special offer reservation:", releaseError)
    })
    console.error("Error creating payment intent:", error)
    if (error instanceof OneClassADayError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
    }
    const specialOfferError = specialOfferErrorResponse(error)
    if (specialOfferError) {
      return NextResponse.json(
        { error: specialOfferError.error, code: specialOfferError.code },
        { status: specialOfferError.status }
      )
    }
    const promotionError = promotionErrorResponse(error)
    if (promotionError) {
      return NextResponse.json(
        { error: promotionError.error, code: promotionError.code },
        { status: promotionError.status }
      )
    }
    if (error instanceof ProviderRecurringCheckoutError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.code === "RECURRING_CONSENT_REQUIRED" ? 400 : 409 }
      )
    }
    if (error instanceof ProviderExecutionResolutionError) {
      return NextResponse.json(
        {
          error:
            "This payment account needs to be revalidated by the studio before embedded checkout can be used.",
          code: error.code,
        },
        { status: 409 }
      )
    }
    if (error instanceof ProviderCheckoutError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        {
          status:
            error.code === "CHECKOUT_PAYMENT_DECLINED"
              ? 402
              : 409,
        }
      )
    }
    const message = error instanceof Error ? error.message : "Failed to create payment"
    if (message === "Class is full" || message === "Waitlist claim is no longer available") {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to create payment" }, { status: 500 })
  }
}
