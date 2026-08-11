import { NextRequest, NextResponse } from "next/server"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { db } from "@/lib/db"
import {
  ProviderVaultPaymentMethodRecoveryError,
  confirmProviderVaultPaymentMethodRecovery,
  holdProviderVaultForPaymentRecoveryReview,
  prepareProviderVaultPaymentMethodRecovery,
} from "@/lib/payments/provider-vault-payment-method-recovery"

function errorStatus(code: ProviderVaultPaymentMethodRecoveryError["code"]) {
  if (code === "INVALID_REQUEST" || code === "CONSENT_REQUIRED") return 400
  if (code === "SUBSCRIPTION_NOT_ELIGIBLE") return 404
  if (code === "SETUP_NOT_CONFIRMED") return 409
  return 409
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  const { subdomain } = await params
  let studioId: string | null = null
  let clientId: string | null = null
  let vaultSubscriberId: string | null = null
  try {
    const body = (await request.json().catch(() => null)) as
      | {
          action?: unknown
          vaultSubscriberId?: unknown
          operationId?: unknown
          providerSetupId?: unknown
          providerConfirmationToken?: unknown
          setupIntentId?: unknown
          recurringConsent?: unknown
        }
      | null
    const action = body?.action
    vaultSubscriberId =
      typeof body?.vaultSubscriberId === "string"
        ? body.vaultSubscriberId.trim()
        : null
    if (
      (action !== "create" && action !== "confirm") ||
      !vaultSubscriberId
    ) {
      return NextResponse.json(
        { error: "A valid action and Vault subscription are required." },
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
        { error: "Please sign in to update this Vault payment method." },
        { status: 401 }
      )
    }
    clientId = decoded.clientId

    if (action === "create") {
      const result = await prepareProviderVaultPaymentMethodRecovery({
        studioId: studio.id,
        clientId: decoded.clientId,
        vaultSubscriberId,
        consentRequest: body?.recurringConsent,
      })
      if (result.completed) {
        return NextResponse.json(result, {
          headers: { "Cache-Control": "no-store" },
        })
      }
      if (result.presentation.kind === "NATIVE_SDK") {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "PROVIDER_UNSUPPORTED",
          "This processor's secure payment-method form is not supported yet. No charge was made.",
          true
        )
      }
      return NextResponse.json(
        {
          presentation: result.presentation,
          ...(result.presentation.kind === "EMBEDDED_WEB"
            ? {
                clientSecret: result.presentation.clientSecret,
                publishableKey: result.presentation.publicKey,
              }
            : {}),
          connectedAccountId: null,
          operationId: result.operationId,
          providerSetupId: result.providerSetupId,
          provider: result.provider,
          providerNeutral: true,
          billingResource: "vault",
        },
        { headers: { "Cache-Control": "no-store" } }
      )
    }

    const operationId =
      typeof body?.operationId === "string" ? body.operationId.trim() : ""
    let providerSetupId =
      typeof body?.providerSetupId === "string"
        ? body.providerSetupId.trim()
        : typeof body?.setupIntentId === "string"
          ? body.setupIntentId.trim()
          : ""
    if (!operationId) {
      return NextResponse.json(
        { error: "The Vault payment-method setup reference is missing." },
        { status: 400 }
      )
    }
    if (!providerSetupId) {
      const operation = await db.paymentOperation.findFirst({
        where: {
          id: operationId,
          studioId: studio.id,
          type: "SETUP_PAYMENT_METHOD",
        },
        select: { providerResourceId: true, requestMetadata: true },
      })
      const metadata = operation?.requestMetadata
      const exactSubscriber = metadata && typeof metadata === "object" && !Array.isArray(metadata)
        ? (metadata as Record<string, unknown>).vaultSubscriberId
        : null
      if (exactSubscriber !== vaultSubscriberId) {
        return NextResponse.json(
          { error: "The Vault payment-method setup reference is missing." },
          { status: 400 }
        )
      }
      providerSetupId = operation?.providerResourceId || ""
    }
    if (!providerSetupId) {
      return NextResponse.json(
        { error: "The Vault payment-method setup reference is missing." },
        { status: 400 }
      )
    }
    const result = await confirmProviderVaultPaymentMethodRecovery({
      studioId: studio.id,
      clientId: decoded.clientId,
      vaultSubscriberId,
      operationId,
      providerSetupId,
      providerConfirmationToken:
        typeof body?.providerConfirmationToken === "string"
          ? body.providerConfirmationToken.trim()
          : null,
    })
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    if (error instanceof ProviderVaultPaymentMethodRecoveryError) {
      if (
        error.requiresManualReview &&
        studioId &&
        clientId &&
        vaultSubscriberId &&
        error.code !== "PROVIDER_MANAGED_REQUIRES_RECONCILIATION"
      ) {
        await holdProviderVaultForPaymentRecoveryReview({
          studioId,
          clientId,
          vaultSubscriberId,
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
    console.error("Provider Vault payment-method recovery failed", error)
    return NextResponse.json(
      {
        error:
          "The Vault payment method could not be updated safely. No charge was made. Please try again or contact the studio.",
      },
      { status: 500 }
    )
  }
}
