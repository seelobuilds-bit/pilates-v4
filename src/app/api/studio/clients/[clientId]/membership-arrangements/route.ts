import { NextRequest, NextResponse } from "next/server"
import type {
  MembershipArrangementAction,
  MembershipArrangementCreditMode,
} from "@prisma/client"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
  createMembershipArrangement,
  loadStudioMembershipCatalogue,
} from "@/lib/payments/membership-arrangement"
import { getProviderCheckoutPublicConfiguration } from "@/lib/payments/provider-platform-runtime"
import { isSameOriginPost } from "@/lib/public-request-security"

const ACTIONS: MembershipArrangementAction[] = [
  "RESTART_MEMBERSHIP",
  "COLLECT_HISTORIC_AND_RESTART",
  "COLLECT_HISTORIC_ONLY",
]
const CREDIT_MODES: MembershipArrangementCreditMode[] = [
  "GRANT_ON_PAYMENT",
  "ALREADY_APPLIED_NO_GRANT",
]

async function access(clientId: string) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth
  const client = await db.client.findFirst({
    where: { id: clientId, studioId: auth.studioId },
    select: { id: true, firstName: true, lastName: true, email: true },
  })
  if (!client) {
    return {
      error: NextResponse.json({ error: "Client not found" }, { status: 404 }),
    }
  }
  return { ...auth, client }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  const { clientId } = await params
  const resolved = await access(clientId)
  if ("error" in resolved) return resolved.error
  const now = new Date()
  await Promise.all([
    db.membershipArrangement.updateMany({
      where: {
        studioId: resolved.studioId,
        clientId,
        status: "PROCESSING",
        payment: {
          is: {
            paymentOperations: {
              some: {
                type: "CREATE_PAYMENT",
                status: "CANCELED",
                lastErrorCode: "CLIENT_ABANDONED_CHECKOUT",
              },
            },
          },
        },
      },
      data: { status: "CANCELLED", cancelledAt: now },
    }),
    db.membershipArrangement.updateMany({
      where: {
        studioId: resolved.studioId,
        clientId,
        status: "PROCESSING",
        payment: {
          is: {
            paymentOperations: {
              some: {
                type: "CREATE_PAYMENT",
                status: "CANCELED",
                lastErrorCode: "CHECKOUT_EXPIRED",
              },
            },
          },
        },
      },
      data: { status: "EXPIRED" },
    }),
  ])
  await db.membershipArrangement.updateMany({
    where: {
      studioId: resolved.studioId,
      clientId,
      status: { in: ["READY", "OPENED"] },
      expiresAt: { lte: now },
    },
    data: { status: "EXPIRED" },
  })
  const [catalogue, plans, arrangements] = await Promise.all([
    loadStudioMembershipCatalogue(resolved.studioId),
    db.clientBookingPlan.findMany({
      where: {
        studioId: resolved.studioId,
        clientId,
        kind: "MEMBERSHIP",
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
      select: {
        id: true,
        title: true,
        status: true,
        autoRenew: true,
        pricePerCycle: true,
        currency: true,
        locationId: true,
        locationName: true,
        currentIntervalStart: true,
        currentIntervalEnd: true,
        nextChargeAt: true,
        stripeSubscriptionId: true,
        stripeProcessor: true,
        updatedAt: true,
        providerBillingAgreements: {
          where: { status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] } },
          select: { id: true, status: true, billingMode: true },
        },
      },
    }),
    db.membershipArrangement.findMany({
      where: { studioId: resolved.studioId, clientId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 20,
      select: {
        id: true,
        status: true,
        action: true,
        offerLabel: true,
        currency: true,
        membershipAmountMinor: true,
        historicAmountMinor: true,
        totalAmountMinor: true,
        startsAt: true,
        nextChargeAt: true,
        expiresAt: true,
        completedAt: true,
        tokenLastFour: true,
        paymentId: true,
        resultPlanId: true,
        createdAt: true,
      },
    }),
  ])
  return NextResponse.json(
    {
      client: resolved.client,
      catalogue,
      plans,
      arrangements,
    },
    { headers: { "Cache-Control": "no-store" } }
  )
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  if (!isSameOriginPost(request)) {
    return NextResponse.json({ error: "Request origin is not allowed." }, { status: 403 })
  }
  const { clientId } = await params
  const resolved = await access(clientId)
  if ("error" in resolved) return resolved.error
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const arrangementId =
    typeof body?.arrangementId === "string" ? body.arrangementId.trim() : ""
  if (!arrangementId) {
    return NextResponse.json({ error: "Membership link reference is required" }, { status: 400 })
  }
  const cancelled = await db.membershipArrangement.updateMany({
    where: {
      id: arrangementId,
      studioId: resolved.studioId,
      clientId,
      status: { in: ["READY", "OPENED"] },
    },
    data: { status: "CANCELLED", cancelledAt: new Date() },
  })
  if (cancelled.count !== 1) {
    return NextResponse.json(
      { error: "Only an unused membership link can be cancelled" },
      { status: 409 }
    )
  }
  return NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } })
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  if (!isSameOriginPost(request)) {
    return NextResponse.json({ error: "Request origin is not allowed." }, { status: 403 })
  }
  const { clientId } = await params
  const resolved = await access(clientId)
  if ("error" in resolved) return resolved.error
  try {
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null
    const action = body?.action as MembershipArrangementAction
    const creditMode = body?.creditMode as MembershipArrangementCreditMode
    if (!ACTIONS.includes(action) || !CREDIT_MODES.includes(creditMode)) {
      return NextResponse.json(
        { error: "Choose how this membership should be restarted" },
        { status: 400 }
      )
    }
    const created = await createMembershipArrangement({
      studioId: resolved.studioId,
      clientId,
      createdByUserId: resolved.userId,
      catalogueKey:
        typeof body?.catalogueKey === "string" ? body.catalogueKey : "",
      action,
      creditMode,
      historicAmountMinor: Number(body?.historicAmountMinor || 0),
      historicReason:
        typeof body?.historicReason === "string" ? body.historicReason : null,
      startsOn: typeof body?.startsOn === "string" ? body.startsOn : "",
      backdatedPeriodConfirmed: body?.backdatedPeriodConfirmed === true,
      existingPlanId:
        typeof body?.existingPlanId === "string" && body.existingPlanId
          ? body.existingPlanId
          : null,
      oldBillingConfirmedStopped: body?.oldBillingConfirmedStopped === true,
      baseUrl: getProviderCheckoutPublicConfiguration().checkoutBaseUrl,
    })
    return NextResponse.json(
      {
        arrangement: {
          id: created.arrangement.id,
          status: created.arrangement.status,
          expiresAt: created.arrangement.expiresAt,
        },
        publicUrl: created.publicUrl,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Membership arrangement could not be prepared",
      },
      { status: 400 }
    )
  }
}
