import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { getStripe, isStripeConfigured } from "@/lib/stripe"
import {
  legacyStudioStripeInfrastructureEnabled,
  legacyStudioStripeInfrastructureRetiredResponse,
} from "@/lib/payments/legacy-studio-stripe-infrastructure"

type RouteContext = { params: Promise<{ accountRecordId: string }> }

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

async function getOwnedAccount(studioId: string, accountRecordId: string) {
  return db.studioStripeAccount.findFirst({
    where: { id: accountRecordId, studioId },
  })
}

async function requireMultiStripeAccess(studioId: string) {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: { multiStripeAccountsAllowed: true },
  })

  return studio?.multiStripeAccountsAllowed === true
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  if (!legacyStudioStripeInfrastructureEnabled()) {
    return legacyStudioStripeInfrastructureRetiredResponse()
  }
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  if (!(await requireMultiStripeAccess(auth.studioId))) {
    return NextResponse.json(
      { error: "Multiple Stripe accounts are not enabled for this studio" },
      { status: 403 }
    )
  }
  const { accountRecordId } = await context.params
  const account = await getOwnedAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Stripe account not found" }, { status: 404 })

  const body = await request.json()
  const label = normalizeOptionalString(body.label) || account.label
  const locationId = body.locationId === null ? null : normalizeOptionalString(body.locationId) ?? account.locationId
  const currency = body.currency ? normalizeCurrencyCode(body.currency) : account.currency
  const isDefault = typeof body.isDefault === "boolean" ? body.isDefault : account.isDefault

  if (locationId) {
    const location = await db.location.findFirst({
      where: { id: locationId, studioId: auth.studioId },
      select: { id: true },
    })
    if (!location) return NextResponse.json({ error: "Location not found" }, { status: 404 })
  }

  const updated = await db.$transaction(async (tx) => {
    if (isDefault) {
      await tx.studioStripeAccount.updateMany({
        where: { studioId: auth.studioId, id: { not: account.id } },
        data: { isDefault: false },
      })
    }

    const record = await tx.studioStripeAccount.update({
      where: { id: account.id },
      data: { label, locationId, currency, isDefault },
    })

    if (isDefault) {
      await tx.studio.update({
        where: { id: auth.studioId },
        data: {
          multiStripeAccountsAllowed: true,
          ...(record.chargesEnabled
            ? {
                multiStripeAccountsEnabled: true,
                stripeAccountId: record.stripeAccountId,
                stripeCurrency: record.currency,
                stripeChargesEnabled: record.chargesEnabled,
                stripePayoutsEnabled: record.payoutsEnabled,
                stripeDetailsSubmitted: record.detailsSubmitted,
                stripeOnboardingComplete: record.onboardingComplete,
              }
            : {}),
        },
      })
    }

    return record
  })

  return NextResponse.json({ account: updated })
}

export async function POST(request: NextRequest, context: RouteContext) {
  if (!legacyStudioStripeInfrastructureEnabled()) {
    return legacyStudioStripeInfrastructureRetiredResponse()
  }
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  if (!isStripeConfigured()) return NextResponse.json({ error: "Stripe is not configured" }, { status: 500 })
  if (!(await requireMultiStripeAccess(auth.studioId))) {
    return NextResponse.json(
      { error: "Multiple Stripe accounts are not enabled for this studio" },
      { status: 403 }
    )
  }

  const { accountRecordId } = await context.params
  const account = await getOwnedAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Stripe account not found" }, { status: 404 })

  const body = await request.json().catch(() => ({}))
  const action = body?.action === "session" ? "session" : "onboarding_link"
  const stripe = getStripe()

  try {
    let stripeAccountId = account.stripeAccountId
    if (account.stripeAccountId.startsWith("pending_")) {
      const studio = await db.studio.findUnique({
        where: { id: auth.studioId },
        include: { owner: true },
      })
      if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

      const createdAccount = await stripe.accounts.create({
        type: "express",
        email: studio.owner.email,
        default_currency: account.currency,
        country: account.country || undefined,
        metadata: {
          studioId: studio.id,
          studioName: studio.name,
          locationId: account.locationId || "",
          source: "current_multi_stripe",
          draftRecordId: account.id,
        },
        business_profile: {
          name: account.locationId ? `${studio.name} - ${account.label}` : studio.name,
          product_description: "Pilates and fitness studio",
        },
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
      })

      stripeAccountId = createdAccount.id

      await db.$transaction(async (tx) => {
        const updated = await tx.studioStripeAccount.update({
          where: { id: account.id },
          data: {
            stripeAccountId,
            country: createdAccount.country || account.country,
            businessName: createdAccount.business_profile?.name || account.label,
            status: createdAccount.charges_enabled ? "ACTIVE" : "PENDING",
            chargesEnabled: createdAccount.charges_enabled,
            payoutsEnabled: createdAccount.payouts_enabled,
            detailsSubmitted: createdAccount.details_submitted,
            onboardingComplete: createdAccount.charges_enabled && createdAccount.payouts_enabled,
          },
        })

        if (updated.isDefault || !studio.stripeAccountId) {
          await tx.studio.update({
            where: { id: studio.id },
            data: {
              multiStripeAccountsAllowed: true,
              multiStripeAccountsEnabled: true,
              stripeAccountId,
              stripeCurrency: updated.currency,
              stripeChargesEnabled: updated.chargesEnabled,
              stripePayoutsEnabled: updated.payoutsEnabled,
              stripeDetailsSubmitted: updated.detailsSubmitted,
              stripeOnboardingComplete: updated.onboardingComplete,
            },
          })
        }
      })
    }

    if (action === "session") {
      const session = await stripe.accountSessions.create({
        account: stripeAccountId,
        components: {
          payments: { enabled: true },
          payouts: { enabled: true },
          balances: { enabled: true },
          notification_banner: { enabled: true },
        },
      })
      return NextResponse.json({ clientSecret: session.client_secret, accountId: stripeAccountId })
    }

    let baseUrl = (process.env.NEXTAUTH_URL || "https://thecurrent.app").trim().replace(/\\n/g, "").replace(/\n/g, "")
    if (!baseUrl.startsWith("http")) baseUrl = `https://${baseUrl}`

    const link = await stripe.accountLinks.create({
      account: stripeAccountId,
      refresh_url: `${baseUrl}/studio/settings?stripe=refresh&account=${account.id}`,
      return_url: `${baseUrl}/studio/settings?stripe=success&account=${account.id}`,
      type: "account_onboarding",
    })

    return NextResponse.json({ url: link.url, accountId: stripeAccountId })
  } catch (error) {
    console.error("Failed to create Stripe account onboarding action:", error)
    return NextResponse.json(
      { error: getErrorMessage(error, "Failed to create Stripe onboarding link") },
      { status: 500 }
    )
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  if (!legacyStudioStripeInfrastructureEnabled()) {
    return legacyStudioStripeInfrastructureRetiredResponse()
  }
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { accountRecordId } = await context.params
  const account = await getOwnedAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Stripe account not found" }, { status: 404 })

  if (!account.stripeAccountId.startsWith("pending_") && !(await requireMultiStripeAccess(auth.studioId))) {
    return NextResponse.json(
      { error: "Multiple Stripe accounts are not enabled for this studio" },
      { status: 403 }
    )
  }

  if (account.stripeAccountId.startsWith("pending_")) {
    await db.studioStripeAccount.delete({
      where: { id: account.id },
    })

    return NextResponse.json({ success: true, deleted: true })
  }

  await db.$transaction(async (tx) => {
    await tx.studioStripeAccount.update({
      where: { id: account.id },
      data: {
        status: "DISABLED",
        disabledAt: new Date(),
        isDefault: false,
        chargesEnabled: false,
        payoutsEnabled: false,
        onboardingComplete: false,
      },
    })

    const studio = await tx.studio.findUnique({
      where: { id: auth.studioId },
      select: { stripeAccountId: true },
    })

    if (studio?.stripeAccountId === account.stripeAccountId) {
      await tx.studio.update({
        where: { id: auth.studioId },
        data: {
          stripeAccountId: null,
          stripeOnboardingComplete: false,
          stripeChargesEnabled: false,
          stripePayoutsEnabled: false,
          stripeDetailsSubmitted: false,
        },
      })
    }
  })

  return NextResponse.json({ success: true })
}
