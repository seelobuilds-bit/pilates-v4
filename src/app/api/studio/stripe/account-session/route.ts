import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getStripe, isStripeConfigured } from "@/lib/stripe"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
  legacyStudioStripeInfrastructureEnabled,
  legacyStudioStripeInfrastructureRetiredResponse,
} from "@/lib/payments/legacy-studio-stripe-infrastructure"

// POST - Create an account session for embedded components
export async function POST(request: NextRequest) {
  if (!legacyStudioStripeInfrastructureEnabled()) {
    return legacyStudioStripeInfrastructureRetiredResponse()
  }
  try {
    if (!isStripeConfigured()) {
      return NextResponse.json({ 
        error: "Stripe is not configured" 
      }, { status: 500 })
    }

    const auth = await requireOwnerStudioAccess()
    if ("error" in auth) {
      return auth.error
    }
    const studioId = auth.studioId

    const body = await request.json().catch(() => ({}))
    const accountRecordId = typeof body?.accountRecordId === "string" ? body.accountRecordId : null

    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: { stripeAccountId: true, multiStripeAccountsAllowed: true },
    })

    if (accountRecordId && !studio?.multiStripeAccountsAllowed) {
      return NextResponse.json(
        { error: "Multiple Stripe accounts are not enabled for this studio" },
        { status: 403 }
      )
    }

    const accountRecord = accountRecordId
      ? await db.studioStripeAccount.findFirst({
          where: { id: accountRecordId, studioId, status: { not: "DISABLED" }, disabledAt: null },
          select: { stripeAccountId: true },
        })
      : null
    const connectedAccountId = accountRecord?.stripeAccountId || studio?.stripeAccountId

    if (!connectedAccountId) {
      return NextResponse.json({ 
        error: "No Stripe account connected" 
      }, { status: 400 })
    }

    const stripe = getStripe()

    // Create an account session for embedded components
    const accountSession = await stripe.accountSessions.create({
      account: connectedAccountId,
      components: {
        payments: { enabled: true },
        payouts: { enabled: true },
        balances: { enabled: true },
        notification_banner: { enabled: true },
      },
    })

    return NextResponse.json({ 
      clientSecret: accountSession.client_secret 
    })
  } catch (error) {
    console.error("Error creating account session:", error)
    return NextResponse.json({ 
      error: "Failed to create account session" 
    }, { status: 500 })
  }
}
