import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "node:crypto"
import { db } from "@/lib/db"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { getStripe, isStripeConfigured } from "@/lib/stripe"
import {
  legacyStudioStripeInfrastructureEnabled,
  legacyStudioStripeInfrastructureRetiredResponse,
} from "@/lib/payments/legacy-studio-stripe-infrastructure"

export const dynamic = "force-dynamic"

function normalizeOptionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === "string" && message.trim()) return message
  }
  return fallback
}

type StripeAccountRecord = Awaited<ReturnType<typeof db.studioStripeAccount.findMany>>[number]

function serializeAccount(account: StripeAccountRecord) {
  const isDraft = account.stripeAccountId.startsWith("pending_")
  return {
    id: account.id,
    label: account.label,
    stripeAccountId: account.stripeAccountId,
    isDraft,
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

export async function GET() {
  if (!legacyStudioStripeInfrastructureEnabled()) {
    return legacyStudioStripeInfrastructureRetiredResponse()
  }
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const studio = await db.studio.findUnique({
    where: { id: auth.studioId },
    select: {
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      stripeAccountId: true,
      stripeCurrency: true,
    },
  })

  const accounts = await db.studioStripeAccount.findMany({
    where: { studioId: auth.studioId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  })

  return NextResponse.json({
    multiStripeAccountsAllowed: (studio?.multiStripeAccountsAllowed ?? false) || accounts.length > 0,
    multiStripeAccountsEnabled:
      studio?.multiStripeAccountsAllowed === true && (studio?.multiStripeAccountsEnabled ?? false),
    legacyAccountId: studio?.stripeAccountId || null,
    legacyCurrency: studio?.stripeCurrency || "usd",
    accounts: accounts.map(serializeAccount),
  }, {
    headers: {
      "Cache-Control": "no-store",
    },
  })
}

export async function POST(request: NextRequest) {
  if (!legacyStudioStripeInfrastructureEnabled()) {
    return legacyStudioStripeInfrastructureRetiredResponse()
  }
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  try {
    const body = await request.json()
    const label = normalizeOptionalString(body.label) || "Payment account"
    const locationId = normalizeOptionalString(body.locationId)
    const currency = normalizeCurrencyCode(body.currency)
    const country = normalizeOptionalString(body.country)
    const isDefault = body.isDefault === true
    const draftOnly = body.draftOnly !== false

    const studio = await db.studio.findUnique({
      where: { id: auth.studioId },
      include: { owner: true },
    })
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    if (!draftOnly && !studio.multiStripeAccountsAllowed) {
      return NextResponse.json(
        { error: "Multiple Stripe accounts are not enabled for this studio" },
        { status: 403 }
      )
    }

    if (locationId) {
      const location = await db.location.findFirst({
        where: { id: locationId, studioId: studio.id },
        select: { id: true },
      })
      if (!location) return NextResponse.json({ error: "Location not found" }, { status: 404 })
    }

    if (draftOnly) {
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
            stripeAccountId: `pending_${randomUUID()}`,
            currency,
            country,
            businessName: label,
            isDefault,
            status: "PENDING",
            chargesEnabled: false,
            payoutsEnabled: false,
            detailsSubmitted: false,
            onboardingComplete: false,
          },
        })

        await tx.studio.update({
          where: { id: studio.id },
          data: {
            multiStripeAccountsAllowed: true,
          },
        })

        return record
      })

      return NextResponse.json({ account: serializeAccount(created) })
    }

    if (!isStripeConfigured()) {
      return NextResponse.json({ error: "Stripe is not configured" }, { status: 500 })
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
        source: "current_multi_stripe",
      },
      business_profile: {
        name: locationId ? `${studio.name} - ${label}` : studio.name,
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

    return NextResponse.json({ account: serializeAccount(created) })
  } catch (error) {
    console.error("Failed to create studio Stripe account:", error)
    return NextResponse.json(
      { error: getErrorMessage(error, "Failed to create Stripe account") },
      { status: 500 }
    )
  }
}
