import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { finalizeGenericBookingCheckout } from "@/lib/payments/provider-booking-finalization"
import { parseProviderCheckoutRequestMetadata } from "@/lib/payments/provider-checkout-service"
import { getProviderCheckoutRefreshService } from "@/lib/payments/provider-platform-runtime"

const CHECKOUT_ID_PATTERN = /^[A-Za-z0-9_-]{8,200}$/

export async function POST(request: NextRequest) {
  let identifiedPaymentId: string | null = null
  try {
    const auth = await resolveMobileStudioAuthContext(
      request.headers.get("authorization")
    )
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }
    if (auth.decoded.role !== "CLIENT") {
      return NextResponse.json(
        { error: "Only clients can confirm booking payments" },
        { status: 403 }
      )
    }

    const body = await request.json().catch(() => ({}))
    const checkoutId =
      typeof body?.checkoutId === "string" ? body.checkoutId.trim() : ""
    if (!CHECKOUT_ID_PATTERN.test(checkoutId)) {
      return NextResponse.json({ error: "Checkout is invalid" }, { status: 400 })
    }

    const clientId = auth.decoded.clientId || auth.decoded.sub
    const operation = await db.paymentOperation.findFirst({
      where: {
        id: checkoutId,
        studioId: auth.studio.id,
        type: "CREATE_PAYMENT",
        payment: {
          studioId: auth.studio.id,
          clientId,
        },
        providerAccount: {
          studioId: auth.studio.id,
        },
      },
      select: {
        id: true,
        requestMetadata: true,
        paymentId: true,
      },
    })
    const requestMetadata = parseProviderCheckoutRequestMetadata(
      operation?.requestMetadata
    )
    if (!operation || requestMetadata?.purpose !== "BOOKING") {
      return NextResponse.json({ error: "Checkout not found" }, { status: 404 })
    }
    identifiedPaymentId = operation.paymentId

    const state = await getProviderCheckoutRefreshService().refresh(checkoutId)
    if (state.paymentId !== operation.paymentId) {
      return NextResponse.json({
        success: false,
        status: "MANUAL_REVIEW",
        paymentId: operation.paymentId,
        message:
          "Payment identity needs review. Do not try to pay again until the studio confirms the outcome.",
      })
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

    const settlement = await finalizeGenericBookingCheckout(checkoutId)
    if (settlement.kind !== "BOOKED" && settlement.kind !== "ALREADY_SETTLED") {
      return NextResponse.json({
        success: false,
        status: "MANUAL_REVIEW",
        paymentId: state.paymentId,
        message:
          "Payment succeeded, but the booking still needs review. Do not pay again.",
      })
    }

    return NextResponse.json({
      success: true,
      status: "SUCCEEDED",
      paymentId: state.paymentId,
      bookingId: settlement.booking.id,
      bookingIds: settlement.bookings.map((booking) => booking.id),
      replay: settlement.kind === "ALREADY_SETTLED",
    })
  } catch (error) {
    console.error("Mobile provider checkout confirmation failed:", error)
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "MOBILE_CHECKOUT_CONFIRMATION_FAILED"
    if (identifiedPaymentId) {
      return NextResponse.json({
        success: false,
        status: "MANUAL_REVIEW",
        paymentId: identifiedPaymentId,
        message:
          "Payment could not be confirmed safely. Do not try to pay again until the studio checks its status.",
        code,
      })
    }
    return NextResponse.json(
      {
        error:
          "Payment could not be confirmed safely. Do not try to pay again until its status is checked.",
        code,
      },
      { status: 409 }
    )
  }
}
