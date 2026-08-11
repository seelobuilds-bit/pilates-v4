import { NextRequest, NextResponse } from "next/server"
import { verifyCheckoutAccessToken } from "@/lib/payments/checkout-contract"
import {
  createProviderCheckoutEnvelopeFromState,
  parseProviderCheckoutRequestMetadata,
} from "@/lib/payments/provider-checkout-service"
import {
  getProviderCheckoutPublicConfiguration,
  getProviderCheckoutRefreshService,
} from "@/lib/payments/provider-platform-runtime"
import { loadProviderCheckoutOperation } from "@/lib/payments/payment-operation-service"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ checkoutId: string }> }
) {
  try {
    const { checkoutId } = await params
    const configuration = getProviderCheckoutPublicConfiguration()
    const claims = verifyCheckoutAccessToken({
      token: request.nextUrl.searchParams.get("token"),
      secret: configuration.checkoutAccessSecret,
      expectedAction: "STATUS",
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
    const state = await getProviderCheckoutRefreshService().refresh(checkoutId)
    const checkout = createProviderCheckoutEnvelopeFromState({
      state,
      purpose: claims.purpose,
      checkoutBaseUrl: configuration.checkoutBaseUrl,
      checkoutAccessSecret: configuration.checkoutAccessSecret,
      cancelUrl: requestMetadata.clientCancelUrl,
    })
    return NextResponse.json({ checkout, paymentId: state.paymentId })
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "CHECKOUT_STATUS_UNAVAILABLE"
    const status =
      code === "CHECKOUT_CONTRACT_ERROR"
        ? 401
        : code === "CHECKOUT_NOT_FOUND"
          ? 404
          : code === "CHECKOUT_PROVIDER_MISMATCH"
            ? 409
            : 503
    return NextResponse.json(
      {
        error:
          status === 401
            ? "Checkout link is invalid or expired"
            : status === 404
              ? "Checkout not found"
              : "Payment status could not be confirmed safely",
        code,
      },
      { status }
    )
  }
}
