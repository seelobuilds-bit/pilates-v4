import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { getStripe, isStripeConfigured } from "@/lib/stripe"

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
          multiStripeAccountsEnabled: true,
          stripeAccountId: record.stripeAccountId,
          stripeCurrency: record.currency,
          stripeChargesEnabled: record.chargesEnabled,
          stripePayoutsEnabled: record.payoutsEnabled,
          stripeDetailsSubmitted: record.detailsSubmitted,
          stripeOnboardingComplete: record.onboardingComplete,
        },
      })
    }

    return record
  })

  return NextResponse.json({ account: updated })
}

export async function POST(request: NextRequest, context: RouteContext) {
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
    if (action === "session") {
      const session = await stripe.accountSessions.create({
        account: account.stripeAccountId,
        components: {
          payments: { enabled: true },
          payouts: { enabled: true },
          balances: { enabled: true },
          notification_banner: { enabled: true },
        },
      })
      return NextResponse.json({ clientSecret: session.client_secret, accountId: account.stripeAccountId })
    }

    let baseUrl = (process.env.NEXTAUTH_URL || "https://thecurrent.app").trim().replace(/\\n/g, "").replace(/\n/g, "")
    if (!baseUrl.startsWith("http")) baseUrl = `https://${baseUrl}`

    const link = await stripe.accountLinks.create({
      account: account.stripeAccountId,
      refresh_url: `${baseUrl}/studio/settings?stripe=refresh&account=${account.id}`,
      return_url: `${baseUrl}/studio/settings?stripe=success&account=${account.id}`,
      type: "account_onboarding",
    })

    return NextResponse.json({ url: link.url, accountId: account.stripeAccountId })
  } catch (error) {
    console.error("Failed to create Stripe account onboarding action:", error)
    return NextResponse.json(
      { error: getErrorMessage(error, "Failed to create Stripe onboarding link") },
      { status: 500 }
    )
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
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

  await db.studioStripeAccount.update({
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

  return NextResponse.json({ success: true })
}
