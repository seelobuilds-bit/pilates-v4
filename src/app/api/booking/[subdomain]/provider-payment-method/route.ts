import { NextRequest, NextResponse } from "next/server"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { db } from "@/lib/db"
import {
  ProviderPlanPaymentMethodRecoveryError,
  confirmProviderPlanPaymentMethodRecovery,
  holdProviderPlanForPaymentRecoveryReview,
  prepareProviderPlanPaymentMethodRecovery,
} from "@/lib/payments/provider-plan-payment-method-recovery"

function errorStatus(code: ProviderPlanPaymentMethodRecoveryError["code"]) {
  if (code === "INVALID_REQUEST" || code === "CONSENT_REQUIRED") return 400
  if (code === "PLAN_NOT_ELIGIBLE") return 404
  if (code === "SETUP_NOT_CONFIRMED") return 409
  if (code === "RECOVERY_CONFLICT") return 409
  if (code === "ROUTE_UNAVAILABLE" || code === "PROVIDER_UNSUPPORTED") return 409
  return 409
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  const { subdomain } = await params
  let planId: string | null = null
  let studioId: string | null = null
  let clientId: string | null = null
  try {
    const body = (await request.json().catch(() => null)) as
      | {
          action?: unknown
          planId?: unknown
          operationId?: unknown
          providerSetupId?: unknown
          setupIntentId?: unknown
          recurringConsent?: unknown
        }
      | null
    const action = body?.action
    planId = typeof body?.planId === "string" ? body.planId.trim() : null
    if ((action !== "create" && action !== "confirm") || !planId) {
      return NextResponse.json(
        { error: "A valid action and billing plan are required." },
        { status: 400 }
      )
    }
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }
    studioId = studio.id
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json(
        { error: "Please sign in to update this payment method." },
        { status: 401 }
      )
    }
    clientId = decoded.clientId

    if (action === "create") {
      const result = await prepareProviderPlanPaymentMethodRecovery({
        studioId: studio.id,
        clientId: decoded.clientId,
        planId,
        consentRequest: body?.recurringConsent,
      })
      if (result.completed) {
        return NextResponse.json(result, {
          headers: { "Cache-Control": "no-store" },
        })
      }
      if (result.presentation.kind !== "EMBEDDED_WEB") {
        throw new ProviderPlanPaymentMethodRecoveryError(
          "PROVIDER_UNSUPPORTED",
          "This processor's secure payment-method form is not supported yet. No charge was made.",
          true
        )
      }
      return NextResponse.json(
        {
          clientSecret: result.presentation.clientSecret,
          publishableKey: result.presentation.publicKey,
          connectedAccountId: null,
          operationId: result.operationId,
          providerSetupId: result.providerSetupId,
          provider: result.provider,
          providerNeutral: true,
        },
        { headers: { "Cache-Control": "no-store" } }
      )
    }

    const operationId =
      typeof body?.operationId === "string" ? body.operationId.trim() : ""
    const providerSetupId =
      typeof body?.providerSetupId === "string"
        ? body.providerSetupId.trim()
        : typeof body?.setupIntentId === "string"
          ? body.setupIntentId.trim()
          : ""
    if (!operationId || !providerSetupId) {
      return NextResponse.json(
        { error: "The payment-method setup reference is missing." },
        { status: 400 }
      )
    }
    const result = await confirmProviderPlanPaymentMethodRecovery({
      studioId: studio.id,
      clientId: decoded.clientId,
      planId,
      operationId,
      providerSetupId,
    })
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    if (error instanceof ProviderPlanPaymentMethodRecoveryError) {
      if (
        error.requiresManualReview &&
        studioId &&
        clientId &&
        planId
      ) {
        await holdProviderPlanForPaymentRecoveryReview({
          studioId,
          clientId,
          planId,
          message: error.message,
        }).catch(() => undefined)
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
    console.error("Provider payment-method recovery failed", error)
    return NextResponse.json(
      {
        error:
          "The payment method could not be updated safely. No charge was made. Please try again or contact the studio.",
      },
      { status: 500 }
    )
  }
}
