import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import { selectRyftPaymentAccount } from "@/lib/ryft-payment-routing"

export const dynamic = "force-dynamic"

/**
 * Provider-neutral account projection for screens that only need payment
 * routing metadata such as the currency assigned to a location. Provider
 * management screens continue to use their explicit Stripe or Ryft routes.
 */
export async function GET() {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const studio = await db.studio.findUnique({
    where: { id: auth.studioId },
    select: {
      id: true,
      subdomain: true,
      paymentProvider: true,
      stripeCurrency: true,
      country: true,
      locations: {
        where: { isActive: true },
        select: { id: true },
      },
    },
  })
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

  try {
    const provider = resolvePaymentProviderForStudio(studio)
    if (provider === "RYFT") {
      const accounts = await db.paymentAccount.findMany({
        where: { studioId: studio.id, provider: "RYFT" },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        select: {
          id: true,
          provider: true,
          providerAccountId: true,
          label: true,
          currency: true,
          country: true,
          locationId: true,
          isDefault: true,
          status: true,
          chargesEnabled: true,
          payoutsEnabled: true,
          detailsSubmitted: true,
          onboardingComplete: true,
          disabledAt: true,
        },
      })
      const readyDefaultAccount = selectRyftPaymentAccount(accounts, {})
      const configuredDefaultAccounts = accounts.filter(
        (account) =>
          account.isDefault && account.locationId === null && account.disabledAt === null
      )
      const configuredDefaultAccount =
        configuredDefaultAccounts.length === 1 ? configuredDefaultAccounts[0] : null
      const defaultCurrency =
        readyDefaultAccount?.currency ||
        configuredDefaultAccount?.currency ||
        (studio.country === "IE" ? "eur" : studio.country === "US" ? "usd" : "gbp")
      const locationRoutes = studio.locations.map((location) => {
        const account = selectRyftPaymentAccount(accounts, { locationId: location.id })
        return {
          locationId: location.id,
          currency: account?.currency || null,
          ready: Boolean(account),
          routedLocationId: account?.locationId || null,
        }
      })
      return NextResponse.json(
        {
          provider,
          defaultCurrency,
          accounts,
          locationRoutes,
        },
        { headers: { "Cache-Control": "no-store" } }
      )
    }

    const accounts = await db.studioStripeAccount.findMany({
      where: { studioId: studio.id },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      select: {
        id: true,
        stripeAccountId: true,
        label: true,
        currency: true,
        country: true,
        locationId: true,
        isDefault: true,
        status: true,
        chargesEnabled: true,
        payoutsEnabled: true,
        onboardingComplete: true,
        disabledAt: true,
      },
    })
    return NextResponse.json(
      {
        provider,
        defaultCurrency: studio.stripeCurrency || "usd",
        accounts,
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Payment provider is not available" },
      { status: 409 }
    )
  }
}
