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
import { isBackupStripeEnabledForStudio } from "@/lib/stripe-payment-processor"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import {
  isRyftPaymentAccountReady,
  selectRyftPaymentAccount,
} from "@/lib/ryft-payment-routing"

export const dynamic = "force-dynamic"

const PUBLIC_BOOKING_DATA_CACHE_CONTROL = "no-store, max-age=0"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    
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
        country: true,
        stripeCurrency: true,
        paymentProvider: true,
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
            payoutsEnabled: true,
            onboardingComplete: true,
          },
        },
        paymentAccounts: {
          where: {
            provider: "RYFT",
          },
          select: {
            id: true,
            provider: true,
            providerAccountId: true,
            currency: true,
            locationId: true,
            isDefault: true,
            status: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            detailsSubmitted: true,
            onboardingComplete: true,
            disabledAt: true,
          },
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

    let paymentProvider: "STRIPE" | "RYFT" = studio.paymentProvider
    let providerSelectionValid = true
    try {
      paymentProvider = resolvePaymentProviderForStudio(studio)
    } catch (error) {
      providerSelectionValid = false
      console.error("Public booking payment provider is not ready", {
        studioId: studio.id,
        error,
      })
    }
    const activeRyftAccounts = studio.paymentAccounts.filter(isRyftPaymentAccountReady)
    const defaultRyftAccount = selectRyftPaymentAccount(studio.paymentAccounts, {})
    const configuredDefaultRyftAccount = studio.paymentAccounts.find(
      (account) => account.isDefault && account.locationId === null && account.disabledAt === null,
    )
    const defaultRyftCurrency =
      defaultRyftAccount?.currency || configuredDefaultRyftAccount?.currency
    const defaultCurrency = (
      paymentProvider === "RYFT"
        ? defaultRyftCurrency || (studio.country === "IE" ? "eur" : studio.country === "US" ? "usd" : "gbp")
        : studio.stripeCurrency || "usd"
    ).toLowerCase()
    const configuredAccounts = studio.stripeAccounts
    const configuredCurrencyByLocationId = new Map(
      configuredAccounts
        .filter((account) => account.locationId && account.currency)
        .map((account) => [account.locationId!, account.currency.toLowerCase()])
    )
    const activePaymentAccounts =
      paymentProvider === "RYFT"
        ? activeRyftAccounts
        : configuredAccounts.filter(
            (account) => account.chargesEnabled && account.onboardingComplete
          )
    const locationCurrencies = studio.locations.map((location) => {
      if (paymentProvider === "RYFT") {
        const account = selectRyftPaymentAccount(studio.paymentAccounts, {
          locationId: location.id,
        })
        return {
          locationId: location.id,
          currency: account?.currency.toLowerCase() || null,
          paymentsEnabled: Boolean(account),
          routedLocationId: account?.locationId || null,
        }
      }

      return {
        locationId: location.id,
        currency:
          configuredCurrencyByLocationId.get(location.id) ||
          inferLocationCurrency(location, defaultCurrency),
        paymentsEnabled: true,
        routedLocationId: location.id,
      }
    })
    const paymentCurrencies = Array.from(
      new Set([
        defaultCurrency,
        ...locationCurrencies
          .map((entry) => entry.currency)
          .filter((currency): currency is string => Boolean(currency)),
        ...activePaymentAccounts.map((account) => account.currency?.toLowerCase()).filter(Boolean),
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

    return NextResponse.json({
      id: studio.id,
      name: studio.name,
      primaryColor: studio.primaryColor,
      timezone: studio.timezone,
      logoUrl: studio.logoUrl,
      logoScale: studio.logoScale,
      stripeCurrency: defaultCurrency,
      defaultCurrency,
      paymentProvider,
      paymentCurrencies,
      locationCurrencies,
      bookingFontKey: brandingFoundation.typography.bodyFontKey,
      brandingFoundation,
      bookingFlowConfig,
      locations: studio.locations,
      classTypes: studio.classTypes
        .filter((classType) => !hiddenClassTypeIds.has(classType.id))
        .map((classType) => presentClassTypeName(classType, presentation)),
      teachers: studio.teachers
        .filter((teacher) => !hiddenTeacherIds.has(teacher.id))
        .map((teacher) => presentTeacher(teacher, presentation)),
      paymentsEnabled:
        providerSelectionValid &&
        (paymentProvider === "RYFT"
          ? Boolean(defaultRyftAccount)
          : isBackupStripeEnabledForStudio(studio) ||
            (studio.stripeChargesEnabled && studio.stripeOnboardingComplete) ||
            activePaymentAccounts.length > 0),
      // Retained during dual-run for older booking clients. It now means the
      // selected provider is ready rather than that Stripe specifically is on.
      stripeEnabled:
        providerSelectionValid &&
        (paymentProvider === "RYFT"
          ? Boolean(defaultRyftAccount)
          : isBackupStripeEnabledForStudio(studio) ||
            (studio.stripeChargesEnabled && studio.stripeOnboardingComplete) ||
            activePaymentAccounts.length > 0),
      hasStore: studio.merchStore?.isEnabled ?? false,
      hasVault: studio.vaultSubscriptionPlans.length > 0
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
