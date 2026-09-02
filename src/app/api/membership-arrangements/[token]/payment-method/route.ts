import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resyncClientBookingPlanAutomationsForClient } from "@/lib/client-booking-plans"
import { loadMembershipArrangementByToken } from "@/lib/payments/membership-arrangement"
import {
  confirmProviderPlanPaymentMethodRecovery,
  ProviderPlanPaymentMethodRecoveryError,
  prepareProviderPlanPaymentMethodRecovery,
} from "@/lib/payments/provider-plan-payment-method-recovery"
import { getProviderCheckoutPublicConfiguration } from "@/lib/payments/provider-platform-runtime"
import {
  buildPublicRateLimitKey,
  checkPublicRateLimit,
  isSameOriginPost,
} from "@/lib/public-request-security"

function errorStatus(code: ProviderPlanPaymentMethodRecoveryError["code"]) {
  if (code === "INVALID_REQUEST" || code === "CONSENT_REQUIRED") return 400
  if (code === "PLAN_NOT_ELIGIBLE") return 404
  return 409
}

async function finishArrangement(arrangementId: string) {
  const completed = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "MembershipArrangement" WHERE id = ${arrangementId} FOR UPDATE`
    )
    const arrangement = await tx.membershipArrangement.findUnique({
      where: { id: arrangementId },
      include: {
        resultPlan: {
          include: {
            providerBillingAgreements: {
              where: { status: "ACTIVE" },
              orderBy: [{ version: "desc" }, { id: "desc" }],
              take: 2,
            },
          },
        },
      },
    })
    if (
      !arrangement?.resultPlan ||
      arrangement.resultPlan.status !== "active" ||
      arrangement.resultPlan.autoRenew !== true ||
      arrangement.resultPlan.providerBillingAgreements.length !== 1
    ) {
      throw new Error(
        "The saved card was confirmed, but the membership still needs a studio review. Do not pay again."
      )
    }
    if (arrangement.existingPlanId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${arrangement.existingPlanId} FOR UPDATE`
      )
      await tx.providerBillingAgreement.updateMany({
        where: {
          clientBookingPlanId: arrangement.existingPlanId,
          status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] },
        },
        data: {
          status: "SUPERSEDED",
          effectiveUntil: new Date(),
          cancelAtPeriodEnd: false,
          canceledAt: new Date(),
        },
      })
      await tx.clientBookingPlan.updateMany({
        where: {
          id: arrangement.existingPlanId,
          studioId: arrangement.studioId,
          clientId: arrangement.clientId,
          kind: "MEMBERSHIP",
        },
        data: {
          status: "cancelled",
          autoRenew: false,
          nextChargeAt: null,
          cancelledAt: new Date(),
          billingFailureMessage: null,
        },
      })
    }
    await tx.membershipArrangement.updateMany({
      where: {
        id: arrangement.id,
        resultPlanId: arrangement.resultPlan.id,
        status: "PROCESSING",
      },
      data: { status: "COMPLETED", completedAt: new Date() },
    })
    return arrangement.resultPlan
  })
  await resyncClientBookingPlanAutomationsForClient(
    completed.studioId,
    completed.clientId
  ).catch((error) => {
    console.error(
      "[MEMBERSHIP ARRANGEMENT] Card authority completed but automation resync failed",
      error
    )
  })
  return completed
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  if (!isSameOriginPost(request)) {
    return NextResponse.json({ error: "Request origin is not allowed." }, { status: 403 })
  }
  const limit = checkPublicRateLimit({
    key: buildPublicRateLimitKey("membership-arrangement-method", request),
    limit: 20,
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
  if (
    arrangement.status !== "PROCESSING" ||
    arrangement.payment?.status !== "SUCCEEDED" ||
    !arrangement.resultPlanId
  ) {
    return NextResponse.json(
      {
        error:
          arrangement.status === "COMPLETED"
            ? "This membership is already active."
            : "The membership payment is still being confirmed. Wait a moment and try again.",
        completed: arrangement.status === "COMPLETED",
      },
      { status: arrangement.status === "COMPLETED" ? 200 : 409 }
    )
  }
  try {
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null
    const action = body?.action
    if (action !== "create" && action !== "confirm") {
      return NextResponse.json({ error: "A valid setup action is required." }, { status: 400 })
    }
    if (action === "create") {
      const baseUrl = getProviderCheckoutPublicConfiguration().checkoutBaseUrl
      const returnUrl = new URL(
        `/membership/arrangement/${encodeURIComponent(token)}`,
        baseUrl
      )
      returnUrl.searchParams.set("payment_return", "membership")
      const prepared = await prepareProviderPlanPaymentMethodRecovery({
        studioId: arrangement.studioId,
        clientId: arrangement.clientId,
        planId: arrangement.resultPlanId,
        consentRequest: body?.recurringConsent,
        returnUrl: returnUrl.toString(),
      })
      if (prepared.completed) {
        await finishArrangement(arrangement.id)
        return NextResponse.json(
          { completed: true, message: prepared.message },
          { headers: { "Cache-Control": "no-store" } }
        )
      }
      return NextResponse.json(
        {
          completed: false,
          operationId: prepared.operationId,
          providerSetupId: prepared.providerSetupId,
          provider: prepared.provider,
          presentation: prepared.presentation,
        },
        { headers: { "Cache-Control": "no-store" } }
      )
    }

    const operationId =
      typeof body?.operationId === "string" ? body.operationId.trim() : ""
    let providerSetupId =
      typeof body?.providerSetupId === "string"
        ? body.providerSetupId.trim()
        : ""
    if (!operationId) {
      return NextResponse.json(
        { error: "The payment-method setup reference is missing." },
        { status: 400 }
      )
    }
    if (!providerSetupId) {
      const operation = await db.paymentOperation.findFirst({
        where: {
          id: operationId,
          studioId: arrangement.studioId,
          type: "SETUP_PAYMENT_METHOD",
        },
        select: { providerResourceId: true },
      })
      providerSetupId = operation?.providerResourceId || ""
    }
    if (!providerSetupId) {
      return NextResponse.json(
        { error: "The payment-method setup reference is missing." },
        { status: 400 }
      )
    }
    const confirmed = await confirmProviderPlanPaymentMethodRecovery({
      studioId: arrangement.studioId,
      clientId: arrangement.clientId,
      planId: arrangement.resultPlanId,
      operationId,
      providerSetupId,
      providerConfirmationToken:
        typeof body?.providerConfirmationToken === "string"
          ? body.providerConfirmationToken.trim()
          : null,
    })
    await finishArrangement(arrangement.id)
    return NextResponse.json(
      { completed: true, message: confirmed.message },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    if (error instanceof ProviderPlanPaymentMethodRecoveryError) {
      if (error.requiresManualReview) {
        await db.membershipArrangement.updateMany({
          where: { id: arrangement.id, status: "PROCESSING" },
          data: { status: "MANUAL_REVIEW", completedAt: new Date() },
        })
      }
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
          manualReviewRequired: error.requiresManualReview,
        },
        { status: errorStatus(error.code) }
      )
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "The payment method could not be verified.",
      },
      { status: 409 }
    )
  }
}
