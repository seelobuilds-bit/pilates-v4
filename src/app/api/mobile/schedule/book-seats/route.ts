import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { POST as bookWithCredits } from "@/app/api/booking/[subdomain]/book/route"
import { POST as preparePayment } from "@/app/api/booking/[subdomain]/create-payment-intent/route"
import { mobileClientBookingRequest } from "@/lib/mobile-client-booking-request"
import { isBackupStripeRequestedForStudio } from "@/lib/stripe-payment-processor"
import { paymentProviderRuntimeEnvironment } from "@/lib/payments/provider-platform-runtime"

const BOOKING_TYPES = new Set(["single", "intro", "recurring", "pack"])

const optionalString = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined

// Books 2-10 spaces in one class for the authenticated mobile client. The
// website booking handlers own capacity checks, credit accounting, provider
// checkout creation and group settlement, so every path delegates to them.
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  if (!body || !Number.isInteger(body.quantity) || body.quantity < 2 || body.quantity > 10 || typeof body.classSessionId !== "string") {
    return NextResponse.json({ error: "Choose between 2 and 10 spaces" }, { status: 400 })
  }
  // One session only. Never forward client-supplied identity or batch selections.
  const selection = {
    classSessionId: body.classSessionId,
    quantity: body.quantity,
    preventDuplicateBooking: true,
    bookingType: BOOKING_TYPES.has(body.bookingType) ? (body.bookingType as string) : "single",
    offerId: optionalString(body.offerId),
    packSize: Number.isInteger(body.packSize) ? (body.packSize as number) : undefined,
    autoRenew: body.autoRenew === true,
    useCredit: body.useCredit === true,
    futureMembershipPlanId: optionalString(body.futureMembershipPlanId),
    paymentAttemptId: optionalString(body.paymentAttemptId),
    recurringConsent: body.recurringConsent,
    customerSavedMethodConsent: body.customerSavedMethodConsent,
    checkoutPresentation: "EMBEDDED_WEB",
  }
  const bridge = await mobileClientBookingRequest(request, selection)
  if ("error" in bridge) return NextResponse.json({ error: bridge.error }, { status: bridge.status })
  const session = await db.classSession.findFirst({
    where: { id: body.classSessionId, studioId: bridge.studio.id },
    select: { locationId: true, classType: { select: { price: true } } },
  })
  if (!session) return NextResponse.json({ error: "Class not found" }, { status: 404 })
  if (selection.useCredit || session.classType.price <= 0) {
    return bookWithCredits(bridge.request, { params: bridge.params })
  }
  const providerRoute = await db.paymentRoute.findFirst({
    where: { studioId: bridge.studio.id, locationId: session.locationId, purpose: "ON_SESSION", environment: paymentProviderRuntimeEnvironment() },
    select: { id: true },
  })
  if (!providerRoute || isBackupStripeRequestedForStudio(bridge.studio)) {
    // Legacy and backup Stripe flows collect card details on the web booking
    // page, which already supports the selected quantity and offer.
    const checkoutUrl = new URL(`/${bridge.studio.subdomain}/book`, request.nextUrl.origin)
    checkoutUrl.searchParams.set("source", "mobile")
    checkoutUrl.searchParams.set("classSessionId", body.classSessionId)
    checkoutUrl.searchParams.set("quantity", String(body.quantity))
    checkoutUrl.searchParams.set("bookingType", selection.bookingType)
    if (selection.offerId) checkoutUrl.searchParams.set("offerId", selection.offerId)
    checkoutUrl.searchParams.set("autoRenew", String(selection.autoRenew))
    return NextResponse.json({ success: false, requiresWebCheckout: true, checkoutUrl: checkoutUrl.toString() })
  }
  const response = await preparePayment(bridge.request, { params: bridge.params })
  if (!response.ok) return response
  const result = await response.json()
  return NextResponse.json({
    ...result,
    success: result.success === true,
    requiresProviderCheckout: Boolean(result.checkout),
    message: result.checkout ? "Complete payment to book these spaces." : result.message,
  })
}
