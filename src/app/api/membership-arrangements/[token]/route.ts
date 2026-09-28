import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import {
  findCompetingMembershipPlanForOffer,
  loadMembershipArrangementByToken,
} from "@/lib/payments/membership-arrangement"
import {
  membershipArrangementStateClosesLink,
  resolveMembershipArrangementPageState,
} from "@/lib/payments/membership-arrangement-page-state"
import { paymentReceiptPath } from "@/lib/payment-receipts/receipt-link"
import {
  buildPublicRateLimitKey,
  checkPublicRateLimit,
} from "@/lib/public-request-security"

function snapshotUpdatedAt(snapshot: unknown) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null
  const value = (snapshot as Record<string, unknown>).updatedAt
  return typeof value === "string" ? value : null
}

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

  // Check the member's real position before the page offers to take money:
  // a newer link, a membership that is already on their account, or a
  // membership that changed after this link was made.
  const now = new Date()
  const unpaidLink = ["READY", "OPENED", "EXPIRED", "CANCELLED"].includes(arrangement.status)
  const newerLink = unpaidLink
    ? await db.membershipArrangement.findFirst({
        where: {
          studioId: arrangement.studioId,
          clientId: arrangement.clientId,
          id: { not: arrangement.id },
          createdAt: { gt: arrangement.createdAt },
        },
        orderBy: { createdAt: "desc" },
        select: { status: true },
      })
    : null
  const competingMembership =
    unpaidLink && arrangement.action !== "COLLECT_HISTORIC_ONLY"
      ? await findCompetingMembershipPlanForOffer(db, {
          studioId: arrangement.studioId,
          clientId: arrangement.clientId,
          replacingPlanId: arrangement.existingPlanId,
          offer: {
            offerId: arrangement.offerId,
            locationId: arrangement.locationId,
            currency: arrangement.currency,
            amountMinor: arrangement.membershipAmountMinor,
            creditsPerInterval: arrangement.creditsPerInterval,
            billingInterval: arrangement.billingInterval === "week" ? "week" : "month",
            billingIntervalCount: arrangement.billingIntervalCount,
          },
        })
      : null
  let existingPlanChanged = false
  if ((arrangement.status === "READY" || arrangement.status === "OPENED") && arrangement.existingPlanId) {
    const existingPlan = await db.clientBookingPlan.findFirst({
      where: { id: arrangement.existingPlanId, studioId: arrangement.studioId, clientId: arrangement.clientId },
      select: { updatedAt: true },
    })
    existingPlanChanged =
      !existingPlan || existingPlan.updatedAt.toISOString() !== snapshotUpdatedAt(arrangement.existingPlanSnapshot)
  }

  const pageState = resolveMembershipArrangementPageState({
    status: arrangement.status,
    expiresAt: arrangement.expiresAt,
    now,
    paymentStatus: arrangement.payment?.status || null,
    paymentOperationStatus: arrangement.payment?.paymentOperations[0]?.status || null,
    resultPlanStatus: arrangement.resultPlan?.status || null,
    newerLinkExists: Boolean(newerLink),
    competingMembershipExists: Boolean(competingMembership),
    existingPlanChanged,
  })
  let status = arrangement.status
  if (membershipArrangementStateClosesLink(pageState) && (status === "READY" || status === "OPENED")) {
    // The same rule the checkout applies: this link can no longer be paid.
    const closed = await db.membershipArrangement.updateMany({
      where: { id: arrangement.id, status: { in: ["READY", "OPENED"] } },
      data: { status: "CANCELLED", cancelledAt: now },
    })
    if (closed.count === 1) status = "CANCELLED"
  }

  const paidPayment =
    arrangement.paymentId &&
    (arrangement.payment?.status === "SUCCEEDED" || arrangement.payment?.status === "PARTIALLY_REFUNDED")
      ? await db.payment.findUnique({
          where: { id: arrangement.paymentId },
          select: { id: true, amount: true, amountMinor: true, settledAt: true, createdAt: true },
        })
      : null

  return NextResponse.json(
    {
      arrangement: {
        id: arrangement.id,
        status,
        pageState,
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
        paymentMethodSetupRequired: pageState === "paid_setup_needed",
        paidAt: paidPayment ? (paidPayment.settledAt || paidPayment.createdAt).toISOString() : null,
        paidAmountMinor: paidPayment ? paidPayment.amountMinor ?? Math.round(paidPayment.amount) : null,
        receiptPath: paidPayment ? paymentReceiptPath(paidPayment.id) : null,
        newerLinkPaid: newerLink?.status === "COMPLETED",
      },
    },
    { headers: { "Cache-Control": "no-store, private" } }
  )
}
