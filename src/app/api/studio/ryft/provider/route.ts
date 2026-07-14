import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { isRyftEnabled } from "@/lib/ryft/config"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import { activateStudioRyftProvider } from "@/lib/ryft-account-service"

export const dynamic = "force-dynamic"

export async function GET() {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const studio = await db.studio.findUnique({
    where: { id: auth.studioId },
    select: { paymentProvider: true, paymentProviderUpdatedAt: true },
  })
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  return NextResponse.json(studio, { headers: { "Cache-Control": "no-store" } })
}

export async function POST(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const body = (await request.json().catch(() => null)) as { provider?: unknown } | null
  const provider = typeof body?.provider === "string" ? body.provider.trim().toUpperCase() : ""
  if (provider !== "RYFT" && provider !== "STRIPE") {
    return NextResponse.json({ error: "provider must be RYFT or STRIPE" }, { status: 400 })
  }

  const studio = await db.studio.findUnique({
    where: { id: auth.studioId },
    select: {
      id: true,
      subdomain: true,
      paymentProvider: true,
      stripeAccountId: true,
      stripeChargesEnabled: true,
      stripeAccounts: {
        where: { status: "ACTIVE", disabledAt: null, chargesEnabled: true },
        select: { id: true },
        take: 1,
      },
      paymentAccounts: {
        where: {
          provider: "RYFT",
          disabledAt: null,
          isDefault: true,
          providerAccountId: { startsWith: "ac_" },
        },
        take: 1,
      },
    },
  })
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

  if (provider === "RYFT") {
    if (!isRyftEnabled()) {
      return NextResponse.json({ error: "Ryft is not enabled in this environment" }, { status: 503 })
    }
    if (studio.paymentAccounts.length === 0) {
      return NextResponse.json(
        {
          error:
            "Complete verification and add a valid payout method to the default Ryft account before switching providers",
        },
        { status: 409 },
      )
    }
    try {
      resolvePaymentProviderForStudio({
        id: studio.id,
        subdomain: studio.subdomain,
        paymentProvider: "RYFT",
      })
      await activateStudioRyftProvider(studio.paymentAccounts[0])
      const updated = await db.studio.findUniqueOrThrow({
        where: { id: auth.studioId },
        select: { paymentProvider: true, paymentProviderUpdatedAt: true },
      })
      return NextResponse.json(updated)
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Ryft rollout policy rejected this studio" },
        { status: 409 },
      )
    }
  } else {
    const legacyStripeReady = Boolean(studio.stripeAccountId && studio.stripeChargesEnabled)
    if (!legacyStripeReady && studio.stripeAccounts.length === 0) {
      return NextResponse.json(
        { error: "A charge-enabled Stripe account is required before rolling back" },
        { status: 409 },
      )
    }
  }

  const updated = await db.studio.update({
    where: { id: auth.studioId },
    data: {
      paymentProvider: provider,
      paymentProviderUpdatedAt: new Date(),
    },
    select: { paymentProvider: true, paymentProviderUpdatedAt: true },
  })
  return NextResponse.json(updated)
}
