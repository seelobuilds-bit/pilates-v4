import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { getStripe, isStripeConfigured } from "@/lib/stripe"
import { getAppBaseUrl } from "@/lib/studio-links"

type RouteContext = {
  params: Promise<{ studioId: string }>
}

function normalizeOptionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function serializeAccount(account: Awaited<ReturnType<typeof db.studioStripeAccount.findMany>>[number]) {
  return {
    id: account.id,
    label: account.label,
    stripeAccountId: account.stripeAccountId,
    currency: account.currency,
    country: account.country,
    businessName: account.businessName,
    isDefault: account.isDefault,
    status: account.status,
    chargesEnabled: account.chargesEnabled,
    payoutsEnabled: account.payoutsEnabled,
    detailsSubmitted: account.detailsSubmitted,
    onboardingComplete: account.onboardingComplete,
    disabledAt: account.disabledAt?.toISOString() || null,
    locationId: account.locationId,
    createdAt: account.createdAt.toISOString(),
    updatedAt: account.updatedAt.toISOString(),
  }
}

async function requireHqAdmin() {
  const session = await getSession()
  return session?.user?.role === "HQ_ADMIN"
}

export async function GET(_request: NextRequest, context: RouteContext) {
  if (!(await requireHqAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { studioId } = await context.params
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      id: true,
      name: true,
      subdomain: true,
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      stripeAccountId: true,
      stripeCurrency: true,
      locations: {
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      },
    },
  })

  if (!studio) {
    return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  }

  const accounts = await db.studioStripeAccount.findMany({
    where: { studioId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  })

  return NextResponse.json({
    studio: {
      id: studio.id,
      name: studio.name,
      subdomain: studio.subdomain,
      multiStripeAccountsAllowed: studio.multiStripeAccountsAllowed,
      multiStripeAccountsEnabled: studio.multiStripeAccountsEnabled,
      legacyAccountId: studio.stripeAccountId,
      legacyCurrency: studio.stripeCurrency || "usd",
    },
    locations: studio.locations,
    accounts: accounts.map(serializeAccount),
  })
}

export async function POST(request: NextRequest, context: RouteContext) {
  if (!(await requireHqAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  if (!isStripeConfigured()) {
    return NextResponse.json({ error: "Stripe is not configured" }, { status: 500 })
  }

  const { studioId } = await context.params
  const body = await request.json()
  const label = normalizeOptionalString(body.label) || "Payment account"
  const locationId = normalizeOptionalString(body.locationId)
  const currency = normalizeCurrencyCode(body.currency)
  const country = normalizeOptionalString(body.country)
  const isDefault = body.isDefault === true

  const studio = await db.studio.findUnique({
    where: { id: studioId },
    include: { owner: true, locations: { select: { id: true, name: true } } },
  })
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

  const location = locationId ? studio.locations.find((item) => item.id === locationId) : null
  if (locationId && !location) {
    return NextResponse.json({ error: "Location not found" }, { status: 404 })
  }

  const stripe = getStripe()
  const account = await stripe.accounts.create({
    type: "express",
    email: studio.owner.email,
    default_currency: currency,
    country: country || undefined,
    metadata: {
      studioId: studio.id,
      studioName: studio.name,
      locationId: locationId || "",
      source: "current_hq_multi_stripe",
    },
    business_profile: {
      name: location ? `${studio.name} - ${location.name}` : `${studio.name} - ${label}`,
      product_description: "Pilates and fitness studio",
    },
    capabilities: {
      card_payments: { requested: true },
      transfers: { requested: true },
    },
  })

  const created = await db.$transaction(async (tx) => {
    if (isDefault) {
      await tx.studioStripeAccount.updateMany({
        where: { studioId: studio.id },
        data: { isDefault: false },
      })
    }

    const record = await tx.studioStripeAccount.create({
      data: {
        studioId: studio.id,
        locationId,
        label,
        stripeAccountId: account.id,
        currency,
        country: account.country || country,
        businessName: account.business_profile?.name || label,
        isDefault,
        status: account.charges_enabled ? "ACTIVE" : "PENDING",
        chargesEnabled: account.charges_enabled,
        payoutsEnabled: account.payouts_enabled,
        detailsSubmitted: account.details_submitted,
        onboardingComplete: account.charges_enabled && account.payouts_enabled,
      },
    })

    await tx.studio.update({
      where: { id: studio.id },
      data: {
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
        ...(isDefault || !studio.stripeAccountId
          ? {
              stripeAccountId: account.id,
              stripeCurrency: currency,
              stripeChargesEnabled: account.charges_enabled,
              stripePayoutsEnabled: account.payouts_enabled,
              stripeDetailsSubmitted: account.details_submitted,
              stripeOnboardingComplete: account.charges_enabled && account.payouts_enabled,
            }
          : {}),
      },
    })

    return record
  })

  const baseUrl = getAppBaseUrl(request.nextUrl.origin)
  const link = await stripe.accountLinks.create({
    account: account.id,
    refresh_url: `${baseUrl}/hq/studios/${studio.id}?tab=onboarding&stripe=refresh`,
    return_url: `${baseUrl}/hq/studios/${studio.id}?tab=onboarding&stripe=return`,
    type: "account_onboarding",
  })

  return NextResponse.json({ account: serializeAccount(created), onboardingUrl: link.url })
}
