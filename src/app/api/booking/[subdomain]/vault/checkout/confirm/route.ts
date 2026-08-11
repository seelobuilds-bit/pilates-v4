import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { parseProviderCheckoutRequestMetadata } from "@/lib/payments/provider-checkout-service"
import { getProviderCheckoutRefreshService } from "@/lib/payments/provider-platform-runtime"
import {
  ProviderVaultCheckoutError,
  finalizeGenericVaultCheckout,
} from "@/lib/payments/provider-vault-checkout"

const CHECKOUT_ID_PATTERN = /^[A-Za-z0-9_-]{8,200}$/

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }
    const body = await request.json().catch(() => ({}))
    const checkoutId =
      typeof body?.checkoutId === "string" ? body.checkoutId.trim() : ""
    if (!CHECKOUT_ID_PATTERN.test(checkoutId)) {
      return NextResponse.json({ error: "Checkout is invalid" }, { status: 400 })
    }

    const operation = await db.paymentOperation.findFirst({
      where: {
        id: checkoutId,
        studioId: studio.id,
        type: "CREATE_PAYMENT",
        payment: {
          studioId: studio.id,
          clientId: decoded.clientId,
        },
        providerAccount: { studioId: studio.id },
      },
      select: {
        id: true,
        requestMetadata: true,
        paymentId: true,
      },
    })
    const metadata = parseProviderCheckoutRequestMetadata(
      operation?.requestMetadata
    )
    if (
      !operation ||
      !metadata ||
      (metadata.purpose !== "VAULT_COURSE" &&
        metadata.purpose !== "VAULT_PLAN_ACCESS")
    ) {
      return NextResponse.json({ error: "Vault checkout not found" }, { status: 404 })
    }

    const state = await getProviderCheckoutRefreshService().refresh(checkoutId)
    if (state.paymentId !== operation.paymentId) {
      return NextResponse.json(
        {
          error: "Checkout payment identity changed",
          status: "MANUAL_REVIEW",
        },
        { status: 409 }
      )
    }
    if (state.status === "OUTCOME_UNKNOWN") {
      return NextResponse.json({
        success: false,
        status: "MANUAL_REVIEW",
        paymentId: state.paymentId,
        message:
          "Payment needs review. Do not try to pay again until the studio confirms the outcome.",
      })
    }
    if (state.status === "TERMINAL_FAILED" || state.status === "CANCELED") {
      return NextResponse.json({
        success: false,
        status: "FAILED",
        paymentId: state.paymentId,
        message: "Payment was not completed.",
      })
    }
    if (state.status !== "SUCCEEDED") {
      return NextResponse.json({
        success: false,
        status: "PROCESSING",
        paymentId: state.paymentId,
        message: "Payment is still being confirmed.",
      })
    }

    const settlement = await finalizeGenericVaultCheckout(checkoutId)
    return NextResponse.json({
      success: true,
      status: "SUCCEEDED",
      paymentId: state.paymentId,
      settlement,
    })
  } catch (error) {
    console.error("Vault checkout confirmation failed:", error)
    if (error instanceof ProviderVaultCheckoutError) {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
          status: "MANUAL_REVIEW",
        },
        { status: error.code === "VAULT_CHECKOUT_NOT_FOUND" ? 404 : 409 }
      )
    }
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "VAULT_CHECKOUT_CONFIRMATION_FAILED"
    return NextResponse.json(
      {
        error:
          "Payment could not be confirmed safely. Do not try to pay again until its status is checked.",
        code,
        status: "MANUAL_REVIEW",
      },
      { status: 409 }
    )
  }
}
