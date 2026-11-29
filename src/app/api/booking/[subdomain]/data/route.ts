import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildStudioBrandingFoundation } from "@/lib/studio-branding-foundation"
import { parseStudioBookingFlowConfig } from "@/lib/booking-flow-config"
import {
  presentClassTypeName,
  presentTeacher,
  resolveBookingFlowPresentationConfig,
} from "@/lib/booking-flow-presentation"
import { inferLocationCurrency } from "@/lib/location-currency"
import {
  isBackupStripeEnabledForStudio,
  isBackupStripeRequestedForStudio,
} from "@/lib/stripe-payment-processor"
import { parseGiftCreditConfig } from "@/lib/gift-credit-config"
import { paymentProviderRuntimeEnvironment } from "@/lib/payments/provider-platform-runtime"
import { listAvailablePaymentRoutes } from "@/lib/payments/payment-routing"
import {
  PAYMENT_ROUTE_CANDIDATE_INCLUDE,
  toPaymentRouteCandidate,
} from "@/lib/payments/payment-routing-service"
import { providerAccountSupportsCustomerSavedMethodCheckout } from "@/lib/payments/provider-customer-saved-method-capability"
import { loadBookingPageFeatures } from "@/lib/booking-page-features"
import { getActiveStudioWaiver, publicWaiverPayload } from "@/lib/studio-waiver"
import { resolveStandardCreditClassTypes } from "@/lib/standard-credit-price"
import { isHiddenFromNormalBooking } from "@/lib/class-event-settings"

export const dynamic = "force-dynamic"

const PUBLIC_BOOKING_DATA_CACHE_CONTROL = "no-store, max-age=0"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const providerEnvironment = paymentProviderRuntimeEnvironment()
    const now = new Date()
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        primaryColor: true,
        timezone: true,
        logoUrl: true,
        logoScale: true,
        stripeCurrency: true,
        stripeChargesEnabled: true,
        backupStripeEnabled: true,
        stripeOnboardingComplete: true,
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
        stripeAccounts: {
          where: {
            disabledAt: null,
            status: { not: "DISABLED" },
          },
          select: {
            currency: true,
            locationId: true,
            isDefault: true,
            chargesEnabled: true,
            onboardingComplete: true,
          },
        },
        paymentRoutes: {
          where: {
            purpose: { in: ["ON_SESSION", "SAVED_METHOD_SETUP", "OFF_SESSION"] },
            environment: providerEnvironment,
          },
          include: PAYMENT_ROUTE_CANDIDATE_INCLUDE,
          orderBy: { version: "desc" },
        },
        typographyConfig: {
          select: {
            displayFontKey: true,
            bodyFontKey: true,
            displayFontFamily: true,
            bodyFontFamily: true,
            displayFontSourceUrl: true,
            bodyFontSourceUrl: true,
          },
        },
        appConfig: {
          select: {
            bookingFlowConfig: true,
            giftCreditConfig: true,
          },
        },
        locations: {
          where: { isActive: true },
          orderBy: { name: "asc" }
        },
        classTypes: {
          where: { isActive: true },
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            description: true,
            duration: true,
            price: true,
            bookingFlowConfig: true,
            imageUrl: true,
          },
        },
        teachers: {
          where: { isActive: true },
          select: {
            id: true,
            user: {
              select: { firstName: true, lastName: true }
            },
          }
        },
        merchStore: {
          select: { isEnabled: true }
        },
        vaultSubscriptionPlans: {
          where: { isActive: true },
          take: 1
        }
      }
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const availableProviderRoutes = listAvailablePaymentRoutes(
      studio.paymentRoutes.map(toPaymentRouteCandidate),
      now
    )
    const availableOnSessionRoutes = availableProviderRoutes.filter(
      (route) => route.purpose === "ON_SESSION"
    )
    const availableSavedMethodRoutes = availableProviderRoutes.filter(
      (route) => route.purpose === "SAVED_METHOD_SETUP"
    )
    const providerLayerConfigured = studio.paymentRoutes.some(
      (route) => route.purpose === "ON_SESSION"
    )
    const emergencyBackupRequested =
      isBackupStripeRequestedForStudio(studio)
    const defaultCurrency = (studio.stripeCurrency || "usd").toLowerCase()
    const configuredCurrencyByLocationId = new Map(
      studio.stripeAccounts
        .filter((account) => account.locationId && account.currency)
        .map((account) => [account.locationId!, account.currency.toLowerCase()])
    )
    const activePaymentAccounts = studio.stripeAccounts.filter((account) => account.chargesEnabled && account.onboardingComplete)
    const locationCurrencies = studio.locations.map((location) => ({
      locationId: location.id,
      currency:
        configuredCurrencyByLocationId.get(location.id) ||
        inferLocationCurrency(location, defaultCurrency),
    }))
    const paymentCurrencies = Array.from(
      new Set([
        defaultCurrency,
        ...locationCurrencies.map((entry) => entry.currency),
        ...activePaymentAccounts.map((account) => account.currency?.toLowerCase()).filter(Boolean),
        ...availableOnSessionRoutes.map((route) => route.currency.toLowerCase()),
      ])
    ).sort()

    const brandingFoundation = buildStudioBrandingFoundation({
      id: studio.id,
      name: studio.name,
      subdomain,
      primaryColor: studio.primaryColor,
      logoUrl: studio.logoUrl,
      logoScale: studio.logoScale,
      stripeCurrency: defaultCurrency,
      typographyConfig: studio.typographyConfig,
    })

    const bookingFlowConfig = parseStudioBookingFlowConfig(studio.appConfig?.bookingFlowConfig)
    const presentation = resolveBookingFlowPresentationConfig(bookingFlowConfig)
    const hiddenClassTypeIds = new Set(presentation.hiddenClassTypeIds)
    const hiddenTeacherIds = new Set(presentation.hiddenTeacherIds)
    const bookingFeatures = await loadBookingPageFeatures(studio.id)
    const [waiver, creditPurchaseClassTypes] = await Promise.all([
      bookingFeatures.waiver === "off" ? null : getActiveStudioWaiver(db, studio.id),
      resolveStandardCreditClassTypes({
        studioId: studio.id,
        bookingFlowConfig: studio.appConfig?.bookingFlowConfig,
        locations: studio.locations,
        now,
      }),
    ])

    return NextResponse.json({
      id: studio.id,
      name: studio.name,
      primaryColor: studio.primaryColor,
      timezone: studio.timezone,
      logoUrl: studio.logoUrl,
      logoScale: studio.logoScale,
      stripeCurrency: defaultCurrency,
      defaultCurrency,
      paymentCurrencies,
      locationCurrencies,
      paymentRouteProviders: emergencyBackupRequested
        ? []
        : availableOnSessionRoutes.map((route) => {
            const savedMethodRoute = availableSavedMethodRoutes.find(
              (candidate) =>
                candidate.providerAccount.id === route.providerAccount.id &&
                candidate.locationScopeKey === route.locationScopeKey &&
                candidate.currency.toLowerCase() === route.currency.toLowerCase()
            )
            // Same rule as checkout: no unretired renewal route means the
            // processor takes one-off payments only (memberships paid once).
            const renewals = studio.paymentRoutes.some(
              (candidate) =>
                (candidate.purpose === "SAVED_METHOD_SETUP" ||
                  candidate.purpose === "OFF_SESSION") &&
                candidate.status !== "RETIRED" &&
                candidate.locationScopeKey === route.locationScopeKey &&
                candidate.currency.toLowerCase() === route.currency.toLowerCase()
            )
            return {
              locationId: route.locationId,
              currency: route.currency.toLowerCase(),
              provider: route.providerAccount.provider,
              renewals,
              customerSavedMethodCheckout:
                Boolean(savedMethodRoute) &&
                providerAccountSupportsCustomerSavedMethodCheckout({
                  provider: route.providerAccount.provider,
                  capabilities: route.providerAccount.capabilities,
                }),
            }
          }),
      bookingFontKey: brandingFoundation.typography.bodyFontKey,
      brandingFoundation,
      bookingFlowConfig,
      giftCreditConfig: parseGiftCreditConfig(studio.appConfig?.giftCreditConfig),
      locations: studio.locations,
      classTypes: studio.classTypes
        .filter((classType) => !hiddenClassTypeIds.has(classType.id) && !isHiddenFromNormalBooking(classType.bookingFlowConfig))
        .map((classType) => presentClassTypeName(classType, presentation)),
      teachers: studio.teachers
        .filter((teacher) => !hiddenTeacherIds.has(teacher.id))
        .map((teacher) => presentTeacher(teacher, presentation)),
      stripeEnabled:
        emergencyBackupRequested
          ? isBackupStripeEnabledForStudio(studio)
          : providerLayerConfigured
          ? availableOnSessionRoutes.length > 0
          : isBackupStripeEnabledForStudio(studio) ||
            (studio.stripeChargesEnabled && studio.stripeOnboardingComplete) ||
            activePaymentAccounts.length > 0,
      hasStore: studio.merchStore?.isEnabled ?? false,
      hasVault: studio.vaultSubscriptionPlans.length > 0,
      bookingFeatures,
      waiver: publicWaiverPayload(waiver),
      creditPurchaseClassTypeIds: Object.fromEntries(creditPurchaseClassTypes),
    }, {
      headers: {
        "Cache-Control": PUBLIC_BOOKING_DATA_CACHE_CONTROL,
      },
    })
  } catch (error) {
    console.error("Failed to fetch studio data:", error)
    return NextResponse.json({ error: "Failed to fetch studio data" }, { status: 500 })
  }
}
