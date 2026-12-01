import { privateJson } from "@/lib/private-api-response"
import { isClientIntroEligible, loadIntroOfferEligibility } from "@/lib/intro-offer-eligibility"
import { getEffectiveMaxAdvanceBookingDays, isInstantWithinAdvanceBookingWindow } from "@/lib/booking-window"
import { formatPublicAvailability } from "@/lib/public-booking-availability"
import { BookingStatus } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { createHash } from "node:crypto"
import { db } from "@/lib/db"
import { NOT_CANCELLED_BY_STUDIO } from "@/lib/class-capacity"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { getZonedDateFilterRangeUtc, resolveStudioTimeZone, resolveClassSessionTimeZone } from "@/lib/timezone"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import { createClientCreditSnapshot } from "@/lib/client-credit-snapshot"
import { listAvailableFutureMembershipCreditPlans } from "@/lib/client-booking-plans"
import { isBackupStripeRequestedForStudio } from "@/lib/stripe-payment-processor"
import { listAvailablePaymentRoutes } from "@/lib/payments/payment-routing"
import { paymentProviderRuntimeEnvironment } from "@/lib/payments/provider-platform-runtime"
import {
  applyClientBookingEligibility,
  calculateBookingFlowPrice,
  getBookingFlowOffers,
  parseStudioBookingFlowConfig,
  resolveBookingFlowOffer,
  classPlacePriceForDisplay,
  resolveClassBookingFlowForLocation,
  type BookingFlowMode,
  bookingClassPhoto,
  DEFAULT_BOOKING_PHOTO_DISPLAY,
  type BookingPhotoDisplay,
} from "@/lib/booking-flow-config"
import { loadBookingPageFeatures } from "@/lib/booking-page-features"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { loadStaffSessionCounts, staffClassPhoto } from "@/lib/staff-app-schedule"
import { parseGiftCreditConfig } from "@/lib/gift-credit-config"
import { appGiftVoucherSettings } from "@/lib/gift-voucher-app-settings"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { loadHiddenEventClassTypeIds } from "@/lib/class-event-visibility"
import { applyEventToMobileBookingAction } from "@/lib/mobile-event-booking-action"
import { resolveStandardCreditClassTypes, selectCreditCatalogSessions } from "@/lib/standard-credit-price"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import {
  PAYMENT_ROUTE_CANDIDATE_INCLUDE,
  toPaymentRouteCandidate,
} from "@/lib/payments/payment-routing-service"

const DATE_ONLY_INPUT_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function parseDateOrFallback(value: string | null, fallback: Date, timeZone: string) {
  if (!value) return fallback
  const range = getZonedDateFilterRangeUtc({ startDate: value, timeZone })
  if (range.gte) return range.gte
  if (DATE_ONLY_INPUT_PATTERN.test(value)) return fallback
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? fallback : parsed
}

function parseEndDateOrFallback(value: string | null, fallback: Date, timeZone: string) {
  if (!value) return fallback
  const range = getZonedDateFilterRangeUtc({ endDate: value, timeZone })
  if (range.lte) return range.lte
  if (DATE_ONLY_INPUT_PATTERN.test(value)) return fallback
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? fallback : parsed
}

function mapSession(session: {
  id: string
  startTime: Date
  endTime: Date
  capacity: number
  teacherId: string
  classType: { id: string; name: string; price: number; bookingFlowConfig?: unknown; imageUrl?: string | null }
  teacher: { user: { firstName: string; lastName: string } }
  location: { id: string; name: string; imageUrl?: string | null }
  _count: { bookings: number }
}, options: { photos?: boolean; photoDisplay?: BookingPhotoDisplay } = {}) {
  // The studio may choose no photos for events, studios or classes (Booking page settings): the
  // field stays in the reply (the app expects it) and is null.
  const photoDisplay = options.photoDisplay ?? DEFAULT_BOOKING_PHOTO_DISPLAY
  return {
    id: session.id,
    startTime: session.startTime.toISOString(),
    endTime: session.endTime.toISOString(),
    capacity: session.capacity,
    bookedCount: session._count.bookings,
    classType: {
      id: session.classType.id,
      name: session.classType.name,
      // An event shows its own price.
      price: classPlacePriceForDisplay({ classType: session.classType, location: session.location }),
      // Members only, while the studio's own look (booking.studioBranding) is on: the class photo.
      ...(options.photos
        ? {
            imageUrl: bookingClassPhoto(
              session.classType.imageUrl,
              photoDisplay,
              classEventSettingsFromConfig(session.classType.bookingFlowConfig).isEvent
            ),
          }
        : {}),
    },
    teacher: {
      id: session.teacherId,
      firstName: session.teacher.user.firstName,
      lastName: session.teacher.user.lastName,
    },
    location: {
      id: session.location.id,
      name: session.location.name,
      ...(options.photos ? { imageUrl: photoDisplay.locations ? session.location.imageUrl ?? null : null } : {}),
    },
  }
}

function bookingOptionCredits(
  bookingType: BookingFlowMode,
  offer: ReturnType<typeof getBookingFlowOffers>[number]
) {
  if ((bookingType === "pack" || bookingType === "intro") && "packSize" in offer) {
    return offer.packSize
  }
  if (bookingType === "recurring" && "creditsPerInterval" in offer) {
    return offer.creditsPerInterval || 1
  }
  return 1
}

function mobileBookingOptions(input: {
  studioConfig: unknown
  classSession: {
    classType: { price: number; bookingFlowConfig?: unknown }
    location: { id: string; name: string }
  }
  currency: string
  introEligible: boolean
  customerSavedMethodAvailable: boolean
  availableCredits?: number
}) {
  const flow = applyClientBookingEligibility(
    resolveClassBookingFlowForLocation({
      studioConfig: input.studioConfig,
      classOverride: input.classSession.classType.bookingFlowConfig,
      locationId: input.classSession.location.id,
      locationName: input.classSession.location.name,
    }),
    { introEligible: input.introEligible }
  )

  // Extra spaces beyond an offer's included credits are charged at the same
  // single-session price the website payment route uses for each seat.
  const singleSeatPrice = calculateBookingFlowPrice({
    basePrice: input.classSession.classType.price,
    bookingType: "single",
    flow,
    offerId: resolveBookingFlowOffer(flow, "single", null)?.id,
  })

  return flow.enabledModes.flatMap((bookingType) =>
    getBookingFlowOffers(flow, bookingType).map((offer) => {
      const credits = bookingOptionCredits(bookingType, offer)
      const offerPrice = calculateBookingFlowPrice({
        basePrice: input.classSession.classType.price,
        bookingType,
        flow,
        packSize: credits,
        offerId: offer.id,
      })
      return {
        id: `${bookingType}:${offer.id}`,
        bookingType,
        offerId: offer.id,
        label: offer.label,
        description: offer.description,
        price: offerPrice,
        // Mirrors create-payment-intent: offer credits fund the first spaces,
        // existing credits fund the next ones, and any remaining spaces are
        // charged at the single-session rate.
        totalPriceByQuantity: Object.fromEntries(Array.from({ length: 10 }, (_, index) => {
          const quantity = index + 1
          const total = quantity === 1
            ? offerPrice
            : bookingType === "single"
              ? quantity * singleSeatPrice
              : offerPrice + Math.max(0, quantity - credits - (input.availableCredits || 0)) * singleSeatPrice
          return [String(quantity), Math.round(total * 100) / 100]
        })),
        currency: normalizeCurrencyCode(input.currency),
        credits,
        recurring: bookingType === "recurring",
        autoRenewAvailable:
          bookingType === "pack" &&
          "autoRenewEnabled" in offer &&
          Boolean(offer.autoRenewEnabled),
        isDefault:
          flow.defaultSelection.mode === bookingType &&
          flow.defaultSelection.offerId === offer.id,
        customerSavedMethodAvailable: input.customerSavedMethodAvailable,
      }
    })
  )
}

const CUSTOMER_SAVED_METHOD_PROVIDERS = new Set([
  "STRIPE",
  "REVOLUT",
  "SQUARE",
  "MOLLIE",
  "PAYPAL",
])

function routeSupportsCustomerSavedMethods(
  route: ReturnType<typeof toPaymentRouteCandidate> | undefined
) {
  if (
    !route ||
    !CUSTOMER_SAVED_METHOD_PROVIDERS.has(route.providerAccount.provider)
  ) {
    return false
  }
  const capabilities = new Set<string>(
    route.providerAccount.capabilities
      .filter((entry) => entry.status === "AVAILABLE")
      .map((entry) => entry.capability)
  )
  return ["EMBEDDED_CHECKOUT", "CUSTOMERS", "SAVED_PAYMENT_METHODS"].every(
    (capability) => capabilities.has(capability)
  )
}

function resolveClientBookingAction(params: {
  startTime: Date
  capacity: number
  bookedCount: number
  classPrice: number
  clientCredits: number
  futureMembershipCreditAvailable: boolean
  futureMembershipPlanId: string | null
  providerCheckoutConfigured: boolean
  isEvent?: boolean
  eventCreditsCanPay?: boolean
  bookingStatus?: BookingStatus | null
}) {
  const classStartsInFuture = params.startTime > new Date()
  const hasActiveBooking =
    !!params.bookingStatus && params.bookingStatus !== "CANCELLED" && params.bookingStatus !== "NO_SHOW"
  const remainingSpots = Math.max(params.capacity - params.bookedCount, 0)
  const isFreeClass = params.classPrice <= 0
  const isPaidClass = params.classPrice > 0
  const shouldUseFutureMembershipCredit =
    params.clientCredits <= 0 && params.futureMembershipCreditAvailable
  const hasCredits = params.clientCredits > 0 || shouldUseFutureMembershipCredit
  const canBook = classStartsInFuture && remainingSpots > 0 && !hasActiveBooking && (isFreeClass || hasCredits)
  const canCheckoutOnWeb = classStartsInFuture && isPaidClass && remainingSpots > 0 && !hasActiveBooking && !hasCredits

  return applyEventToMobileBookingAction({
    availableCredits: params.clientCredits,
    futureMembershipCreditAvailable: params.futureMembershipCreditAvailable,
    futureMembershipPlanId:
      canBook && isPaidClass && shouldUseFutureMembershipCredit
        ? params.futureMembershipPlanId
        : null,
    canBook,
    canCheckoutOnWeb,
    canCheckoutInApp: canCheckoutOnWeb && params.providerCheckoutConfigured,
    bookingActionLabel:
      canBook && isPaidClass
        ? "Book with 1 credit"
        : canCheckoutOnWeb
          ? "Book class"
          : canBook
            ? "Book free"
            : null,
    bookingActionDescription:
      canBook && isPaidClass
        ? shouldUseFutureMembershipCredit
          ? "This class can use 1 credit from your next membership period. If that renewal payment fails, the booking will be released."
          : `${params.clientCredits} class credit${params.clientCredits === 1 ? "" : "s"} available. This booking will use 1 credit.`
        : canCheckoutOnWeb
          ? `${params.clientCredits} credits at this location. Pay for this class or choose a membership or class pack.`
          : canBook && isFreeClass
            ? "Free class — no credits or card payment needed."
            : null,
  }, {
    isEvent: params.isEvent === true,
    creditsCanPay: params.eventCreditsCanPay === true,
    open: classStartsInFuture && remainingSpots > 0 && !hasActiveBooking,
  })
}

export async function GET(request: NextRequest) {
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
    const studio = auth.studio
    const studioSummary = toMobileStudioSummary(studio)
    const studioTimeZone = resolveStudioTimeZone({
      studioTimeZone: studio.timezone,
      country: studio.country,
    })

    const rawMode = request.nextUrl.searchParams.get("mode") || "booked"
    const from = parseDateOrFallback(request.nextUrl.searchParams.get("from"), new Date(), studioTimeZone)
    const defaultTo = new Date(from)
    defaultTo.setDate(defaultTo.getDate() + (decoded.role === "CLIENT" && rawMode === "booked" ? 90 : 14))
    const to = parseEndDateOrFallback(request.nextUrl.searchParams.get("to"), defaultTo, studioTimeZone)
    const mode = rawMode

    if (to < from) {
      return NextResponse.json({ error: "Invalid date range" }, { status: 400 })
    }

    if (decoded.role === "OWNER" || decoded.role === "TEACHER") {
      const sessions = await db.classSession.findMany({
        where: {
          studioId: studio.id,
          startTime: {
            gte: from,
            lte: to,
          },
          ...(decoded.role === "TEACHER" && decoded.teacherId ? { teacherId: decoded.teacherId } : {}),
          ...NOT_CANCELLED_BY_STUDIO,
        },
        include: {
          classType: {
            select: { id: true, name: true, price: true, bookingFlowConfig: true, imageUrl: true },
          },
          teacher: {
            include: {
              user: {
                select: {
                  firstName: true,
                  lastName: true,
                },
              },
            },
          },
          location: {
            select: { id: true, name: true, timezone: true, imageUrl: true },
          },
          _count: {
            select: {
              bookings: {
                where: {
                  status: { in: ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] },
                },
              },
            },
          },
        },
        orderBy: { startTime: "asc" },
        take: 300,
      })

      // The new team look (apps.staffNewLook) also shows check-ins, waiting lists and class photos.
      // Off = the same reply as before.
      const staffCounts = (await isStudioFeatureOn(studio.id, "apps.staffNewLook"))
        ? await loadStaffSessionCounts(studio.id, sessions.map((session) => session.id))
        : null

      return privateJson({
        role: decoded.role,
        studio: studioSummary,
        from: from.toISOString(),
        to: to.toISOString(),
        mode,
        items: sessions.map((session) => {
          const item = mapSession(session)
          if (!staffCounts) return item
          return {
            ...item,
            classType: { ...item.classType, imageUrl: staffClassPhoto(session.classType.imageUrl) },
            ...(staffCounts.get(session.id) ?? { checkedInCount: 0, waitlistCount: 0 }),
          }
        }),
      })
    }

    const clientId = decoded.clientId || decoded.sub
    // Class and studio photos go to members only while the studio's own look is switched on.
    const showStudioPhotos = await isStudioFeatureOn(studio.id, "booking.studioBranding")
    const settings = await db.studioAppConfig.findUnique({
      where: { studioId: studio.id }, select: { bookingFlowConfig: true, giftCreditConfig: true },
    })
    const bookingSettings = parseStudioBookingFlowConfig(settings?.bookingFlowConfig).normal
    const giftSettings = parseGiftCreditConfig(settings?.giftCreditConfig)
    // Only the client-facing presentation settings travel to the app. Offers
    // and pricing rules stay server-side and are expressed as booking options.
    const bookingFeatures = await loadBookingPageFeatures(studio.id)
    const mobileBookingSettings = {
      defaultPublicView: bookingSettings.defaultPublicView,
      publicViewToggleEnabled: bookingSettings.publicViewToggleEnabled,
      buyCreditsOnlyEnabled: bookingSettings.buyCreditsOnlyEnabled,
      // The apps show "Gift vouchers" (the booking page's ?gift=1) when the studio sells them.
      giftVouchersEnabled: giftSettings.enabled && (giftSettings.allowSingleCredits || giftSettings.allowClassPacks),
      // Newer apps sell the gift in the app (same purchase route as the booking page) when this is
      // here; without it they keep opening ?gift=1.
      inAppGiftVouchers: appGiftVoucherSettings(giftSettings),
      publicAvailabilityDisplay: bookingSettings.publicAvailabilityDisplay,
      lowAvailabilityThreshold: bookingSettings.lowAvailabilityThreshold,
      bookingStartDate: bookingSettings.bookingStartDate,
      maxAdvanceBookingDays: bookingSettings.maxAdvanceBookingDays,
      memberMaxAdvanceBookingDays: bookingSettings.memberMaxAdvanceBookingDays,
      // Sprint switches the apps will follow (the booking page already does).
      locationFirst: bookingFeatures.locationFirst,
      scrollToConfirm: bookingFeatures.scrollToConfirm,
      chooseCredits: bookingFeatures.chooseCredits,
      addPersonLater: bookingFeatures.addPersonLater,
      waiver: bookingFeatures.waiver,
    }
    // Optional location filter for "Choose the location first".
    const requestedLocationId = request.nextUrl.searchParams.get("locationId")?.trim() || null

    if (mode === "catalog") {
      const catalogFrom = new Date()
      const catalogTo = new Date(catalogFrom)
      catalogTo.setDate(catalogTo.getDate() + 120)

      const [catalogSessions, providerRoutes, introEligible] =
        await Promise.all([
          db.classSession.findMany({
            where: {
              studioId: studio.id,
              startTime: {
                gt: catalogFrom,
                lte: catalogTo,
              },
              classType: { isActive: true },
              location: { isActive: true },
              ...NOT_CANCELLED_BY_STUDIO,
            },
            select: {
              classTypeId: true,
              locationId: true,
              classType: {
                select: {
                  id: true,
                  name: true,
                  price: true,
                  bookingFlowConfig: true,
                },
              },
              location: {
                select: { id: true, name: true, timezone: true, imageUrl: true },
              },
            },
            distinct: ["classTypeId", "locationId"],
            orderBy: [{ startTime: "asc" }, { id: "asc" }],
            take: 200,
          }),
          db.paymentRoute.findMany({
            where: {
              studioId: studio.id,
              purpose: "ON_SESSION",
              environment: paymentProviderRuntimeEnvironment(),
            },
            include: PAYMENT_ROUTE_CANDIDATE_INCLUDE,
          }),
          loadIntroOfferEligibility(db, studio.id).then((rule) =>
            isClientIntroEligible(db, { studioId: studio.id, clientId, rule })
          ),
        ])

      const bookingFlowConfig = parseStudioBookingFlowConfig(
        settings?.bookingFlowConfig
      )
      if (!bookingFlowConfig.normal.buyCreditsOnlyEnabled) {
        return privateJson({
          role: "CLIENT",
          bookingSettings: mobileBookingSettings,
          studio: studioSummary,
          from: catalogFrom.toISOString(),
          to: catalogTo.toISOString(),
          mode,
          bookingCatalog: [],
          items: [],
        })
      }

      const availableProviderRoutes = listAvailablePaymentRoutes(
        providerRoutes.map(toPaymentRouteCandidate)
      )
      const providerCheckoutLocations = new Set(
        availableProviderRoutes
          .filter((route) => route.locationId)
          .map((route) => route.locationId as string)
      )
      if (isBackupStripeRequestedForStudio(studio)) {
        for (const session of catalogSessions) {
          providerCheckoutLocations.add(session.location.id)
        }
      }
      const currencyForLocation = (locationId: string) =>
        availableProviderRoutes.find((route) => route.locationId === locationId)
          ?.currency || studioSummary.currency || "EUR"
      const customerSavedMethodAvailableForLocation = (locationId: string) =>
        isBackupStripeRequestedForStudio(studio) ||
        routeSupportsCustomerSavedMethods(
          availableProviderRoutes.find((route) => route.locationId === locationId)
        )

      // Credits bought on their own are priced from each location's standard class type (RRF-040),
      // so the catalogue offers only that class type's packs and memberships there, never events.
      const catalogLocations = Array.from(
        new Map(catalogSessions.map((session) => [session.location.id, session.location])).values()
      )
      const standardCreditClassTypes = await resolveStandardCreditClassTypes({
        studioId: studio.id,
        bookingFlowConfig: settings?.bookingFlowConfig,
        locations: catalogLocations,
      })
      const creditCatalogSessions = selectCreditCatalogSessions(catalogSessions, standardCreditClassTypes)

      type CatalogEntry = {
        id: string
        bookingOption: ReturnType<typeof mobileBookingOptions>[number]
        location: { id: string; name: string }
        classType: { id: string; name: string; price: number }
        requiresProviderCheckout: boolean
      }
      const catalogEntries = new Map<string, CatalogEntry>()
      for (const session of creditCatalogSessions) {
        const options = mobileBookingOptions({
          studioConfig: settings?.bookingFlowConfig,
          classSession: session,
          currency: currencyForLocation(session.location.id),
          introEligible,
          customerSavedMethodAvailable:
            customerSavedMethodAvailableForLocation(session.location.id),
        })
        // Single class credits are sold here too, like "Buy credits only" on the
        // website (Riverflow, 27 Nov 2026). The purchase buys one credit.

        for (const option of options) {
          const key = JSON.stringify({
            bookingType: option.bookingType,
            offerId: option.offerId,
            label: option.label,
            description: option.description,
            price: option.price,
            currency: option.currency,
            credits: option.credits,
            recurring: option.recurring,
            autoRenewAvailable: option.autoRenewAvailable,
            locationId: session.location.id,
          })
          const existing = catalogEntries.get(key)
          if (existing) {
            if (session.classType.id.localeCompare(existing.classType.id) < 0) {
              existing.classType = {
                id: session.classType.id,
                name: session.classType.name,
                price: classPlacePriceForDisplay({ classType: session.classType, location: session.location }),
              }
            }
            continue
          }
          catalogEntries.set(key, {
            id: `offer-${createHash("sha256").update(key).digest("hex").slice(0, 20)}`,
            bookingOption: option,
            location: session.location,
            classType: {
              id: session.classType.id,
              name: session.classType.name,
              price: classPlacePriceForDisplay({ classType: session.classType, location: session.location }),
            },
            requiresProviderCheckout: providerCheckoutLocations.has(
              session.location.id
            ),
          })
        }
      }
      const bookingTypeRank: Record<string, number> = {
        intro: 0,
        recurring: 1,
        pack: 2,
      }
      const bookingCatalog = Array.from(catalogEntries.values()).sort(
        (left, right) => {
          const typeDifference =
            (bookingTypeRank[left.bookingOption.bookingType] ?? 99) -
            (bookingTypeRank[right.bookingOption.bookingType] ?? 99)
          if (typeDifference !== 0) return typeDifference
          const labelDifference = left.bookingOption.label.localeCompare(
            right.bookingOption.label
          )
          if (labelDifference !== 0) return labelDifference
          return left.location.name.localeCompare(right.location.name)
        }
      )

      return privateJson({
        role: "CLIENT",
        bookingSettings: mobileBookingSettings,
        studio: studioSummary,
        from: catalogFrom.toISOString(),
        to: catalogTo.toISOString(),
        mode,
        bookingCatalog,
        items: [],
      })
    }

    if (mode === "all") {
      // Events show in the app only when also shown on the booking page (left out in the query, so
      // the row limit is spent on classes the customer can see).
      const hiddenEventClassTypeIds = await loadHiddenEventClassTypeIds(studio.id)
      const [
        sessions,
        bookings,
        client,
        futureMembershipPlans,
        providerRoutes,
        introEligible,
      ] = await Promise.all([
        db.classSession.findMany({
          where: {
            studioId: studio.id,
            ...(requestedLocationId ? { locationId: requestedLocationId } : {}),
            startTime: {
              gte: from,
              lte: to,
            },
            ...NOT_CANCELLED_BY_STUDIO,
            ...(hiddenEventClassTypeIds.length > 0 ? { classTypeId: { notIn: hiddenEventClassTypeIds } } : {}),
          },
          include: {
            classType: {
              select: {
                id: true,
                name: true,
                price: true,
                bookingFlowConfig: true,
                imageUrl: true,
              },
            },
            teacher: {
              include: {
                user: {
                  select: {
                    firstName: true,
                    lastName: true,
                  },
                },
              },
            },
            location: {
              select: { id: true, name: true, timezone: true, imageUrl: true },
            },
            _count: {
              select: {
                bookings: {
                  where: {
                    status: { in: ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] },
                  },
                },
              },
            },
          },
          orderBy: { startTime: "asc" },
          take: 300,
        }),
        db.booking.findMany({
          where: {
            studioId: studio.id,
            clientId,
            classSession: {
              startTime: {
                gte: from,
                lte: to,
              },
            },
          },
          select: {
            id: true,
            status: true,
            classSessionId: true,
          },
        }),
        getClientCreditSummary(db, {
          studio,
          studioId: studio.id,
          clientId,
        }),
        listAvailableFutureMembershipCreditPlans(db, {
          studio,
          studioId: studio.id,
          clientId,
        }),
        db.paymentRoute.findMany({
          where: {
            studioId: studio.id,
            purpose: "ON_SESSION",
            environment: paymentProviderRuntimeEnvironment(),
          },
          include: PAYMENT_ROUTE_CANDIDATE_INCLUDE,
        }),
        loadIntroOfferEligibility(db, studio.id).then((rule) =>
          isClientIntroEligible(db, { studioId: studio.id, clientId, rule })
        ),
      ])

      const memberships = await db.clientBookingPlan.findMany({
        where: { studioId: studio.id, clientId, kind: "MEMBERSHIP", status: { in: ["active", "ending"] } },
        select: { locationId: true },
      })
      const activeBookings = bookings.filter((booking) => booking.status !== "CANCELLED" && booking.status !== "NO_SHOW")
      const bookingsBySession = new Map(activeBookings.map((booking) => [booking.classSessionId, booking]))
      const waitlists = await db.waitlist.findMany({
        where: { studioId: studio.id, clientId, classSessionId: { in: sessions.map((session) => session.id) }, status: { in: ["WAITING", "NOTIFIED"] } },
        select: { id: true, classSessionId: true, status: true, position: true },
      })
      const waitlistsBySession = new Map(waitlists.map((entry) => [entry.classSessionId, entry]))
      const creditByLocation = new Map(client.balances.map((balance) => [balance.locationId, balance.credits]))
      const availableProviderRoutes = listAvailablePaymentRoutes(
        providerRoutes.map(toPaymentRouteCandidate)
      )
      const providerCheckoutLocations = new Set(
        availableProviderRoutes
          .filter((route) => route.locationId)
          .map((route) => route.locationId as string)
      )
      if (isBackupStripeRequestedForStudio(studio)) {
        for (const session of sessions) {
          providerCheckoutLocations.add(session.location.id)
        }
      }

      const currencyForSession = (session: { location: { id: string } }) =>
        availableProviderRoutes.find(
          (route) => route.locationId === session.location.id
        )?.currency || studioSummary.currency || "EUR"
      const customerSavedMethodAvailableForSession = (session: {
        location: { id: string }
      }) =>
        isBackupStripeRequestedForStudio(studio) ||
        routeSupportsCustomerSavedMethods(
          availableProviderRoutes.find(
            (route) => route.locationId === session.location.id
          )
        )

      // Apply the studio's client-facing booking settings exactly as the
      // website does: hidden classes/teachers and the advance booking window.
      const items = sessions.filter((session) =>
        !bookingSettings.hiddenClassTypeIds.includes(session.classType.id) &&
        // Events (hidden ones are left out by the query) are not limited to the booking window.
        !bookingSettings.hiddenTeacherIds.includes(session.teacherId) &&
        (classEventSettingsFromConfig(session.classType.bookingFlowConfig).isEvent || isInstantWithinAdvanceBookingWindow({
          instant: session.startTime,
          timeZone: resolveClassSessionTimeZone({
            classSessionTimeZone: session.timezone,
            locationTimeZone: session.location.timezone,
            studioTimeZone: studio.timezone,
            country: studio.country,
          }),
          maxAdvanceBookingDays: getEffectiveMaxAdvanceBookingDays(settings?.bookingFlowConfig, {
            hasActiveMembership: memberships.some((plan) => !plan.locationId || plan.locationId === session.location.id),
          }),
          bookingStartDate: bookingSettings.bookingStartDate,
        }))
      ).map((session) => {
        const booking = bookingsBySession.get(session.id)
        // An event is sold at its own price only; credits count only when the event allows them.
        const event = classEventSettingsFromConfig(session.classType.bookingFlowConfig)
        const creditsBlocked = event.isEvent && !event.creditsCanPay
        const clientCredits = creditsBlocked
          ? 0
          : client.locationScoped
            ? creditByLocation.get(session.location.id) || 0
            : client.total
        const futureMembershipCredit = creditsBlocked ? undefined : futureMembershipPlans.find(
          (plan) =>
            (!client.locationScoped || plan.locationId === session.location.id) &&
            session.startTime >= plan.intervalStart &&
            session.startTime < plan.intervalEnd
        )
        const bookingCurrency = currencyForSession(session)

        const mapped = mapSession(session, { photos: showStudioPhotos, photoDisplay: bookingSettings.photoDisplay })
        const remainingSpots = Math.max(0, session.capacity - session._count.bookings)

        return {
          ...mapped,
          classType: { ...mapped.classType, name: bookingSettings.hideClassTypeNames ? "Class" : session.classType.name },
          teacher: {
            ...mapped.teacher,
            firstName: bookingSettings.hideTeacherNames ? "Instructor" : session.teacher.user.firstName,
            lastName: bookingSettings.hideTeacherNames ? "" : session.teacher.user.lastName,
          },
          remainingSpots,
          isEvent: event.isEvent,
          availabilityLabel: formatPublicAvailability({
            spotsLeft: remainingSpots,
            capacity: session.capacity,
            display: bookingSettings.publicAvailabilityDisplay,
            lowAvailabilityThreshold: bookingSettings.lowAvailabilityThreshold,
          }),
          canJoinWaitlist: !booking && session.startTime > new Date() && remainingSpots === 0 && !waitlistsBySession.has(session.id),
          waitlist: booking ? null : waitlistsBySession.get(session.id) || null,
          bookingId: booking?.id,
          bookingStatus: booking?.status,
          // Free classes book directly; they never need a payment option.
          bookingOptions: session.classType.price > 0
            ? mobileBookingOptions({
                studioConfig: settings?.bookingFlowConfig,
                classSession: session,
                currency: bookingCurrency,
                availableCredits: clientCredits,
                introEligible,
                customerSavedMethodAvailable:
                  customerSavedMethodAvailableForSession(session),
              }).filter((option) => !event.isEvent || option.bookingType === "single")
            : [],
          ...resolveClientBookingAction({
            startTime: session.startTime,
            capacity: session.capacity,
            bookedCount: session._count.bookings,
            classPrice: classPlacePriceForDisplay({ classType: session.classType, location: session.location }),
            clientCredits,
            futureMembershipCreditAvailable: Boolean(futureMembershipCredit),
            futureMembershipPlanId: futureMembershipCredit?.planId || null,
            // Events are paid on the web booking page (event price only).
            providerCheckoutConfigured: !event.isEvent && providerCheckoutLocations.has(
              session.location.id
            ),
            bookingStatus: booking?.status,
            isEvent: event.isEvent,
            eventCreditsCanPay: event.creditsCanPay,
          }),
        }
      })

      return privateJson({
        role: "CLIENT",
        bookingSettings: mobileBookingSettings,
        studio: studioSummary,
        from: from.toISOString(),
        to: to.toISOString(),
        mode,
        creditSnapshot: createClientCreditSnapshot(client),
        items,
      })
    }

    const [bookings, clientCredits] = await Promise.all([
      db.booking.findMany({
        where: {
          studioId: studio.id,
          clientId,
          status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
          classSession: {
            startTime: {
              gte: from,
              lte: to,
            },
          },
        },
        include: {
          classSession: {
            include: {
              classType: {
                select: { id: true, name: true, price: true, bookingFlowConfig: true, imageUrl: true },
              },
              teacher: {
                include: {
                  user: {
                    select: {
                      firstName: true,
                      lastName: true,
                    },
                  },
                },
              },
              location: {
                select: { id: true, name: true, timezone: true, imageUrl: true },
              },
              _count: {
                select: {
                  bookings: {
                    where: {
                      status: { in: ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: {
          classSession: {
            startTime: "asc",
          },
        },
        take: 300,
      }),
      getClientCreditSummary(db, {
        studio,
        studioId: studio.id,
        clientId,
      }),
    ])

    return privateJson({
      role: "CLIENT",
      bookingSettings: mobileBookingSettings,
      studio: studioSummary,
      from: from.toISOString(),
      to: to.toISOString(),
      mode,
      creditSnapshot: createClientCreditSnapshot(clientCredits),
      // A group booking is one Booking row per space. Number the spaces so
      // the apps can tell otherwise identical upcoming cards apart.
      items: bookings.map((booking) => {
        const groupSeats = bookings
          .filter((candidate) => candidate.classSessionId === booking.classSessionId)
          .sort((left, right) =>
            (left.seatNumber || 0) - (right.seatNumber || 0) ||
            left.createdAt.getTime() - right.createdAt.getTime() ||
            left.id.localeCompare(right.id)
          )
        return {
          ...mapSession(booking.classSession, { photos: showStudioPhotos }),
          bookingId: booking.id,
          bookingStatus: booking.status,
          seatNumber: groupSeats.findIndex((candidate) => candidate.id === booking.id) + 1,
          seatCount: groupSeats.length,
        }
      }),
    })
  } catch (error) {
    console.error("Mobile schedule error:", error)
    return NextResponse.json({ error: "Failed to load schedule" }, { status: 500 })
  }
}
