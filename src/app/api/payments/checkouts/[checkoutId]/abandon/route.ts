import { NextRequest, NextResponse } from "next/server"
import { verifyCheckoutAccessToken } from "@/lib/payments/checkout-contract"
import {
  createProviderCheckoutEnvelopeFromState,
  parseProviderCheckoutRequestMetadata,
} from "@/lib/payments/provider-checkout-service"
import {
  getProviderCheckoutPublicConfiguration,
  getProviderCheckoutService,
} from "@/lib/payments/provider-platform-runtime"
import {
  abandonProviderCheckoutOperation,
  loadProviderCheckoutOperation,
} from "@/lib/payments/payment-operation-service"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ checkoutId: string }> }
) {
  try {
    const { checkoutId } = await params
    const configuration = getProviderCheckoutPublicConfiguration()
    const claims = verifyCheckoutAccessToken({
      token: request.nextUrl.searchParams.get("token"),
      secret: configuration.checkoutAccessSecret,
      expectedAction: "ABANDON",
    })
    if (claims.checkoutId !== checkoutId) {
      return NextResponse.json({ error: "Checkout link is invalid" }, { status: 401 })
    }
    const initial = await loadProviderCheckoutOperation(checkoutId)
    const requestMetadata = parseProviderCheckoutRequestMetadata(
      initial?.requestMetadata
    )
    if (!initial || !requestMetadata || requestMetadata.purpose !== claims.purpose) {
      return NextResponse.json({ error: "Checkout not found" }, { status: 404 })
    }
    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (body?.presentation === "HOSTED_REDIRECT") {
      const result = await getProviderCheckoutService().switchEmbeddedToHosted({
        operationId: checkoutId,
      })
      return NextResponse.json(result, {
        headers: { "Cache-Control": "no-store" },
      })
    }
    const abandoned = await abandonProviderCheckoutOperation({
      operationId: checkoutId,
    })
    if (!abandoned.found || !abandoned.state) {
      return NextResponse.json({ error: "Checkout not found" }, { status: 404 })
    }
    const checkout = createProviderCheckoutEnvelopeFromState({
      state: abandoned.state,
      purpose: claims.purpose,
      checkoutBaseUrl: configuration.checkoutBaseUrl,
      checkoutAccessSecret: configuration.checkoutAccessSecret,
      cancelUrl: requestMetadata.clientCancelUrl,
    })
    return NextResponse.json(
      { checkout, paymentId: abandoned.state.paymentId, abandoned: abandoned.changed },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "CHECKOUT_ABANDON_FAILED"
    return NextResponse.json(
      {
        error:
          code === "CHECKOUT_CONTRACT_ERROR"
            ? "Checkout link is invalid or expired"
            : "The checkout could not be closed safely. Please check its status before trying again.",
        code,
      },
      { status: code === "CHECKOUT_CONTRACT_ERROR" ? 401 : 409 }
    )
  }
}
