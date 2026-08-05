import { NextRequest, NextResponse } from "next/server"
import { verifyCheckoutAccessToken } from "@/lib/payments/checkout-contract"
import { finalizeGenericBookingCheckout } from "@/lib/payments/provider-booking-finalization"
import { finalizeGenericCreditCheckout } from "@/lib/payments/provider-credit-purchase"
import { settleGenericStoreCheckout } from "@/lib/payments/provider-store-order"
import { finalizeGenericVaultCheckout } from "@/lib/payments/provider-vault-checkout"
import { parseProviderCheckoutRequestMetadata } from "@/lib/payments/provider-checkout-service"
import {
  getProviderCheckoutPublicConfiguration,
  getProviderCheckoutRefreshService,
} from "@/lib/payments/provider-platform-runtime"
import { loadProviderCheckoutOperation } from "@/lib/payments/payment-operation-service"

type PublicCheckoutStatus =
  | "SUCCEEDED"
  | "PROCESSING"
  | "FAILED"
  | "MANUAL_REVIEW"

function redirectToClient(input: {
  clientReturnUrl: string
  checkoutId: string
  purpose: string
  status: PublicCheckoutStatus
}) {
  const destination = new URL(input.clientReturnUrl)
  destination.searchParams.set("provider_checkout_id", input.checkoutId)
  destination.searchParams.set("provider_checkout_purpose", input.purpose)
  destination.searchParams.set("provider_checkout_status", input.status)
  return NextResponse.redirect(destination)
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ checkoutId: string }> }
) {
  const { checkoutId } = await params
  let trustedReturn:
    | { clientReturnUrl: string; purpose: string }
    | null = null
  try {
    const configuration = getProviderCheckoutPublicConfiguration()
    const claims = verifyCheckoutAccessToken({
      token: request.nextUrl.searchParams.get("token"),
      secret: configuration.checkoutAccessSecret,
      expectedAction: "COMPLETE",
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
    trustedReturn = {
      clientReturnUrl: requestMetadata.clientReturnUrl,
      purpose: claims.purpose,
    }

    const state = await getProviderCheckoutRefreshService().refresh(checkoutId)
    if (state.status === "OUTCOME_UNKNOWN") {
      return redirectToClient({
        clientReturnUrl: requestMetadata.clientReturnUrl,
        checkoutId,
        purpose: claims.purpose,
        status: "MANUAL_REVIEW",
      })
    }
    if (state.status === "TERMINAL_FAILED" || state.status === "CANCELED") {
      if (claims.purpose === "STORE_ORDER") {
        await settleGenericStoreCheckout(checkoutId)
      }
      return redirectToClient({
        clientReturnUrl: requestMetadata.clientReturnUrl,
        checkoutId,
        purpose: claims.purpose,
        status: "FAILED",
      })
    }
    if (state.status !== "SUCCEEDED") {
      return redirectToClient({
        clientReturnUrl: requestMetadata.clientReturnUrl,
        checkoutId,
        purpose: claims.purpose,
        status: "PROCESSING",
      })
    }

    if (claims.purpose === "BOOKING") {
      await finalizeGenericBookingCheckout(checkoutId)
    } else if (
      claims.purpose === "CREDIT_PURCHASE" ||
      claims.purpose === "GIFT_CREDIT_PURCHASE"
    ) {
      await finalizeGenericCreditCheckout(checkoutId)
    } else if (claims.purpose === "STORE_ORDER") {
      await settleGenericStoreCheckout(checkoutId)
    } else if (
      claims.purpose === "VAULT_COURSE" ||
      claims.purpose === "VAULT_PLAN_ACCESS"
    ) {
      await finalizeGenericVaultCheckout(checkoutId)
    } else {
      return NextResponse.json(
        { error: "Checkout fulfillment is not available for this purpose" },
        { status: 409 }
      )
    }

    return redirectToClient({
      clientReturnUrl: requestMetadata.clientReturnUrl,
      checkoutId,
      purpose: claims.purpose,
      status: "SUCCEEDED",
    })
  } catch (error) {
    console.error("Provider checkout completion failed:", error)
    if (trustedReturn) {
      return redirectToClient({
        clientReturnUrl: trustedReturn.clientReturnUrl,
        checkoutId,
        purpose: trustedReturn.purpose,
        status: "MANUAL_REVIEW",
      })
    }
    return NextResponse.json(
      {
        error: "Payment was received but fulfillment could not be confirmed safely.",
        code:
          error && typeof error === "object" && "code" in error
            ? String(error.code)
            : "CHECKOUT_COMPLETION_FAILED",
      },
      { status: 409 }
    )
  }
}
