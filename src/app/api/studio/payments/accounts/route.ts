import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"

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
          providerAccountId: true,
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
          defaultCurrency: studio.stripeCurrency || "gbp",
          accounts,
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
