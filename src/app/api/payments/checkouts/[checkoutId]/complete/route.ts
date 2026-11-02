import { NextRequest, NextResponse } from "next/server"
import { verifyCheckoutAccessToken } from "@/lib/payments/checkout-contract"
import { finalizeGenericBookingCheckout } from "@/lib/payments/provider-booking-finalization"
import { finalizeGenericCreditCheckout } from "@/lib/payments/provider-credit-purchase"
import { settleGenericStoreCheckout } from "@/lib/payments/provider-store-order"
import { finalizeGenericVaultCheckout } from "@/lib/payments/provider-vault-checkout"
import { finalizeMembershipArrangementCheckout } from "@/lib/payments/membership-arrangement-finalization"
import { parseProviderCheckoutRequestMetadata } from "@/lib/payments/provider-checkout-service"
import {
  getProviderCheckoutPublicConfiguration,
  getProviderCheckoutRefreshService,
  getProviderCheckoutService,
} from "@/lib/payments/provider-platform-runtime"
import { loadProviderCheckoutOperation } from "@/lib/payments/payment-operation-service"
import { createProviderCheckoutEnvelopeFromState } from "@/lib/payments/provider-checkout-service"

export const maxDuration = 60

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

    await getProviderCheckoutService().confirmReturnedCustomerCardSetup({
      operationId: checkoutId,
    })
    const state = await getProviderCheckoutRefreshService().refresh(checkoutId, {
      completeApprovedPayment: true,
    })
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
    } else if (claims.purpose === "MEMBERSHIP_ARRANGEMENT") {
      await finalizeMembershipArrangementCheckout(checkoutId)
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
    const body = await request.json().catch(() => ({}))
    const providerConfirmationToken =
      typeof body?.providerConfirmationToken === "string"
        ? body.providerConfirmationToken
        : ""
    const savedPaymentMethodId =
      typeof body?.savedPaymentMethodId === "string"
        ? body.savedPaymentMethodId.trim()
        : ""
    const recoverSavedPayment = body?.recoverSavedPayment === true
    if (providerConfirmationToken.length > 16_384) {
      return NextResponse.json(
        { error: "The processor confirmation token is invalid" },
        { status: 400 }
      )
    }
    if (
      Number(Boolean(providerConfirmationToken)) +
        Number(Boolean(savedPaymentMethodId)) +
        Number(recoverSavedPayment) >
      1
    ) {
      return NextResponse.json(
        { error: "Choose one payment confirmation action" },
        { status: 400 }
      )
    }
    if (providerConfirmationToken) {
      const completed = await getProviderCheckoutService().confirmEmbedded({
        operationId: checkoutId,
        providerConfirmationToken,
      })
      return NextResponse.json(completed)
    }
    if (savedPaymentMethodId) {
      if (savedPaymentMethodId.length > 200 || /[\r\n\0]/.test(savedPaymentMethodId)) {
        return NextResponse.json(
          { error: "The saved payment method selection is invalid" },
          { status: 400 }
        )
      }
      const completed = await getProviderCheckoutService()
        .confirmCustomerInitiatedSavedPayment({
          operationId: checkoutId,
          localPaymentMethodId: savedPaymentMethodId,
        })
      return NextResponse.json(completed)
    }
    if (recoverSavedPayment) {
      const completed = await getProviderCheckoutService()
        .recoverCustomerInitiatedSavedPayment({ operationId: checkoutId })
      return NextResponse.json(completed)
    }

    const state = await getProviderCheckoutRefreshService().refresh(checkoutId, {
      completeApprovedPayment: true,
    })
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
        : "CHECKOUT_COMPLETION_FAILED"
    const status =
      code === "CHECKOUT_PAYMENT_DECLINED"
        ? 402
        : code === "CHECKOUT_CONTRACT_ERROR"
          ? 401
          : code === "CHECKOUT_STATE_INVALID"
            ? 404
            : code === "CHECKOUT_BUSY"
              ? 409
              : 503
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Payment could not be confirmed safely.",
        code,
      },
      { status }
    )
  }
}
