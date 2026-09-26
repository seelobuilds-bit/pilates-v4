import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { POST as bookWithCredits } from "@/app/api/booking/[subdomain]/book/route"
import { POST as preparePayment } from "@/app/api/booking/[subdomain]/create-payment-intent/route"
import { mobileClientBookingRequest } from "@/lib/mobile-client-booking-request"
import { isBackupStripeRequestedForStudio } from "@/lib/stripe-payment-processor"
import { paymentProviderRuntimeEnvironment } from "@/lib/payments/provider-platform-runtime"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"

const BOOKING_TYPES = new Set(["single", "intro", "recurring", "pack"])

const optionalString = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined

// A customer who still has to agree to the studio's waiver is sent to the booking page for this
// class; the app already opens web checkout links.
async function withWaiverHandoff(response: Response, checkoutUrl: URL) {
  if (response.status !== 409) return response
  const data = await response.clone().json().catch(() => null)
  if (data?.code !== "WAIVER_REQUIRED") return response
  return NextResponse.json({
    success: false,
    requiresWebCheckout: true,
    checkoutUrl: checkoutUrl.toString(),
    error: data.error,
    code: data.code,
  })
}

// Books 2-10 spaces in one class for the authenticated mobile client. The
// website booking handlers own capacity checks, credit accounting, provider
// checkout creation and group settlement, so every path delegates to them.
// It also carries this sprint's choices for one place: an extra place for someone else
// ("addPerson" + optional "guestName") or a chosen balance ("creditGrantId").
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const singlePlaceChoice = body?.addPerson === true || typeof body?.creditGrantId === "string"
  const minimumQuantity = singlePlaceChoice ? 1 : 2
  if (!body || !Number.isInteger(body.quantity) || body.quantity < minimumQuantity || body.quantity > 10 || typeof body.classSessionId !== "string") {
    return NextResponse.json({ error: "Choose between 2 and 10 spaces" }, { status: 400 })
  }
  if (body.addPerson === true && body.quantity !== 1) {
    return NextResponse.json({ error: "Add one extra place at a time" }, { status: 400 })
  }
  // One session only. Never forward client-supplied identity or batch selections.
  const selection = {
    classSessionId: body.classSessionId,
    quantity: body.quantity,
    preventDuplicateBooking: body.addPerson !== true,
    addPerson: body.addPerson === true ? true : undefined,
    guestName: body.addPerson === true ? optionalString(body.guestName) : undefined,
    creditGrantId: optionalString(body.creditGrantId),
    bookingLinkCode: optionalString(body.bookingLinkCode),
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
    select: { locationId: true, classType: { select: { price: true, bookingFlowConfig: true } } },
  })
  if (!session) return NextResponse.json({ error: "Class not found" }, { status: 404 })
  // Events are booked on the web event checkout (their own price only), as in the one-place route.
  if (classEventSettingsFromConfig(session.classType.bookingFlowConfig).isEvent) {
    const checkoutUrl = new URL(`/${bridge.studio.subdomain}/book`, request.nextUrl.origin)
    checkoutUrl.searchParams.set("source", "mobile")
    checkoutUrl.searchParams.set("classSessionId", body.classSessionId)
    checkoutUrl.searchParams.set("quantity", String(body.quantity))
    return NextResponse.json({
      success: false,
      requiresWebCheckout: true,
      checkoutUrl: checkoutUrl.toString(),
      message: "Events are booked at their own price on the booking page.",
    })
  }
  const waiverCheckoutUrl = new URL(`/${bridge.studio.subdomain}/book`, request.nextUrl.origin)
  waiverCheckoutUrl.searchParams.set("source", "mobile")
  waiverCheckoutUrl.searchParams.set("classSessionId", body.classSessionId)
  if (selection.useCredit || session.classType.price <= 0) {
    return withWaiverHandoff(await bookWithCredits(bridge.request, { params: bridge.params }), waiverCheckoutUrl)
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
    if (selection.addPerson) checkoutUrl.searchParams.set("addPerson", "1")
    if (selection.bookingLinkCode) checkoutUrl.searchParams.set("link", selection.bookingLinkCode)
    return NextResponse.json({ success: false, requiresWebCheckout: true, checkoutUrl: checkoutUrl.toString() })
  }
  const response = await preparePayment(bridge.request, { params: bridge.params })
  if (!response.ok) return withWaiverHandoff(response, waiverCheckoutUrl)
  const result = await response.json()
  return NextResponse.json({
    ...result,
    success: result.success === true,
    requiresProviderCheckout: Boolean(result.checkout),
    message: result.checkout ? "Complete payment to book these spaces." : result.message,
  })
}
