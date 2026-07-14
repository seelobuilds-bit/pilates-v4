import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { confirmAndFulfilCapturedRyftCheckout } from "@/lib/ryft-captured-fulfillment"

function requiredId(value: unknown, field: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${field} is required`)
  }
  return value.trim()
}

function parseRyftConfirmation(body: Record<string, unknown>) {
  if (typeof body.provider !== "string" || body.provider.toUpperCase() !== "RYFT") {
    throw new Error("This confirmation endpoint requires a Ryft payment")
  }
  const paymentId = requiredId(body.paymentId, "paymentId")
  const references = [body.providerPaymentId, body.paymentReference, body.paymentSessionId]
    .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
    .map((value) => value.trim())
  if (references.length === 0) throw new Error("paymentSessionId is required")
  if (new Set(references).size !== 1) {
    throw new Error("Ryft payment references do not match")
  }
  return { paymentId, paymentSessionId: references[0] }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const raw = await request.json()
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return NextResponse.json({ error: "Invalid confirmation request" }, { status: 400 })
    }
    const { paymentId, paymentSessionId } = parseRyftConfirmation(raw as Record<string, unknown>)
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded) {
      return NextResponse.json({ error: "Please sign in before confirming payment" }, { status: 401 })
    }

    const payment = await db.payment.findFirst({
      where: {
        id: paymentId,
        provider: "RYFT",
        studioId: decoded.studioId,
        clientId: decoded.clientId,
        studio: { subdomain },
      },
      select: {
        id: true,
        studioId: true,
        clientId: true,
        providerPaymentSessionId: true,
        merchOrder: { select: { id: true } },
      },
    })
    if (!payment || !payment.merchOrder) {
      return NextResponse.json({ error: "Store payment not found" }, { status: 404 })
    }
    if (
      payment.providerPaymentSessionId &&
      payment.providerPaymentSessionId !== paymentSessionId
    ) {
      return NextResponse.json({ error: "Payment Session does not match this order" }, { status: 409 })
    }

    const fulfilment = await confirmAndFulfilCapturedRyftCheckout({
      paymentId: payment.id,
      paymentSessionId,
    })
    if (fulfilment.kind !== "store_order") {
      return NextResponse.json({ error: "Payment context mismatch" }, { status: 409 })
    }
    if (fulfilment.outcome === "ROLLED_BACK") {
      return NextResponse.json(
        {
          error: "The order could not be fulfilled and the captured payment has been rolled back.",
          refundStatus: fulfilment.refund.refundStatus,
        },
        { status: 409 },
      )
    }
    return NextResponse.json({ success: true, provider: "RYFT", order: fulfilment.result })
  } catch (error) {
    console.error("Failed to confirm Ryft store payment:", error)
    const message = error instanceof Error ? error.message : "Failed to confirm payment"
    const status = /sign in/i.test(message)
      ? 401
      : /required|invalid|does not match|not captured|not a store/i.test(message)
      ? 400
      : /not found/i.test(message)
        ? 404
        : 500
    return NextResponse.json({ error: message }, { status })
  }
}
