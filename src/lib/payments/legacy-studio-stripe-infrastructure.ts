import { NextResponse } from "next/server"

/**
 * Temporary compatibility switch for the old studio-facing Stripe Connect
 * settings and manual-charge APIs. Staging disables these routes so QA cannot
 * accidentally bypass the provider-neutral account selected for a location.
 * Historical webhooks, transaction references, and subscription records stay
 * available for migration, refunds, and reconciliation.
 */
export function legacyStudioStripeInfrastructureEnabled(
  environment: Record<string, string | undefined> = process.env
) {
  return environment.PAYMENT_LEGACY_STUDIO_STRIPE_INFRASTRUCTURE_ENABLED !== "false"
}

export function legacyStudioStripeInfrastructureRetiredResponse() {
  return NextResponse.json(
    {
      error:
        "The old Stripe studio controls are retired in this environment. Use Payment processors and routing.",
      code: "LEGACY_STUDIO_STRIPE_INFRASTRUCTURE_RETIRED",
    },
    { status: 410 }
  )
}
