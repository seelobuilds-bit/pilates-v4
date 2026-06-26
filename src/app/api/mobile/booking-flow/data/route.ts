import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { parseStudioBookingFlowConfig } from "@/lib/booking-flow-config"
import { inferLocationCurrency } from "@/lib/location-currency"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import { toMobileStudioSummary } from "@/lib/studio-read-models"

export const dynamic = "force-dynamic"

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      if (auth.reason === "invalid_token") return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded
    if (decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Only clients can access the booking flow" }, { status: 403 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studio.id },
      select: {
        id: true,
        name: true,
        subdomain: true,
        primaryColor: true,
        timezone: true,
        country: true,
        stripeCurrency: true,
        stripeChargesEnabled: true,
        stripeOnboardingComplete: true,
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
        locationScopedCreditsEnabled: true,
        appConfig: {
          select: {
            bookingFlowConfig: true,
          },
        },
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
        locations: {
          where: { isActive: true },
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            zipCode: true,
            timezone: true,
          },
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
          orderBy: { user: { firstName: "asc" } },
          select: {
            id: true,
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
    })

    if (!studio || studio.subdomain !== auth.studio.subdomain) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const clientId = decoded.clientId || decoded.sub
    const creditSummary = await getClientCreditSummary(db, {
      studio,
      studioId: studio.id,
      clientId,
    })

    const defaultCurrency = (studio.stripeCurrency || "usd").toLowerCase()
    const configuredCurrencyByLocationId = new Map(
      studio.stripeAccounts
        .filter((account) => account.locationId && account.currency)
        .map((account) => [account.locationId!, account.currency.toLowerCase()])
    )
    const activePaymentAccounts = studio.stripeAccounts.filter((account) => account.chargesEnabled && account.onboardingComplete)
    const locationCurrencies = studio.locations.map((location) => ({
      locationId: location.id,
      currency: configuredCurrencyByLocationId.get(location.id) || inferLocationCurrency(location, defaultCurrency),
    }))

    return NextResponse.json({
      role: decoded.role,
      studio: toMobileStudioSummary(studio),
      client: {
        credits: creditSummary.total,
        locationScopedCreditsEnabled: creditSummary.locationScoped,
        creditBalances: creditSummary.balances,
      },
      timezone: studio.timezone,
      stripeEnabled:
        (studio.stripeChargesEnabled && studio.stripeOnboardingComplete) ||
        activePaymentAccounts.length > 0,
      defaultCurrency,
      locationCurrencies,
      bookingFlowConfig: parseStudioBookingFlowConfig(studio.appConfig?.bookingFlowConfig),
      locations: studio.locations,
      classTypes: studio.classTypes,
      teachers: studio.teachers.map((teacher) => ({
        id: teacher.id,
        firstName: teacher.user.firstName,
        lastName: teacher.user.lastName,
      })),
    })
  } catch (error) {
    console.error("Mobile booking flow data error:", error)
    return NextResponse.json({ error: "Failed to load booking flow" }, { status: 500 })
  }
}
