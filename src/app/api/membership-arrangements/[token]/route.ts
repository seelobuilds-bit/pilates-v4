import { NextRequest, NextResponse } from "next/server"
import { loadMembershipArrangementByToken } from "@/lib/payments/membership-arrangement"
import {
  buildPublicRateLimitKey,
  checkPublicRateLimit,
} from "@/lib/public-request-security"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const limit = checkPublicRateLimit({
    key: buildPublicRateLimitKey("membership-arrangement-read", request),
    limit: 60,
    windowMs: 15 * 60_000,
  })
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    )
  }
  const { token } = await params
  const arrangement = await loadMembershipArrangementByToken(token)
  if (!arrangement) {
    return NextResponse.json({ error: "This membership link is not valid." }, { status: 404 })
  }
  return NextResponse.json(
    {
      arrangement: {
        id: arrangement.id,
        status: arrangement.status,
        action: arrangement.action,
        creditMode: arrangement.creditMode,
        studio: arrangement.studio,
        clientFirstName: arrangement.client.firstName,
        locationName: arrangement.location.name,
        offerLabel: arrangement.offerLabel,
        offerDescription: arrangement.offerDescription,
        currency: arrangement.currency,
        membershipAmountMinor: arrangement.membershipAmountMinor,
        historicAmountMinor: arrangement.historicAmountMinor,
        totalAmountMinor: arrangement.totalAmountMinor,
        historicReason: arrangement.historicReason,
        creditsPerInterval: arrangement.creditsPerInterval,
        billingInterval: arrangement.billingInterval,
        billingIntervalCount: arrangement.billingIntervalCount,
        startsAt: arrangement.startsAt,
        intervalEndsAt: arrangement.intervalEndsAt,
        nextChargeAt: arrangement.nextChargeAt,
        expiresAt: arrangement.expiresAt,
        paymentStatus: arrangement.payment?.status || null,
        paymentOperationStatus:
          arrangement.payment?.paymentOperations[0]?.status || null,
        resultPlanStatus: arrangement.resultPlan?.status || null,
        paymentMethodSetupRequired:
          arrangement.status === "PROCESSING" &&
          arrangement.payment?.status === "SUCCEEDED" &&
          arrangement.resultPlan?.status === "manual_review",
      },
    },
    { headers: { "Cache-Control": "no-store, private" } }
  )
}
