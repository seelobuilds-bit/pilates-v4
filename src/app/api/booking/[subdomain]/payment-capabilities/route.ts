import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { isBackupStripeRequestedForStudio } from "@/lib/stripe-payment-processor"
import { providerSupportsCustomerSavedMethodCheckout } from "@/lib/payments/provider-customer-saved-method-capability"
import { paymentProviderRuntimeEnvironment } from "@/lib/payments/provider-platform-runtime"
import { resolvePaymentRouteFromDatabase } from "@/lib/payments/payment-routing-service"

export const dynamic = "force-dynamic"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  const { subdomain } = await params
  const studio = await db.studio.findUnique({
    where: { subdomain },
    select: { id: true, stripeCurrency: true, backupStripeEnabled: true },
  })
  if (!studio) {
    return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  }

  const requestedLocationId = request.nextUrl.searchParams.get("locationId")
  const locationId = requestedLocationId?.trim() || null
  if (locationId) {
    const location = await db.location.findFirst({
      where: { id: locationId, studioId: studio.id, isActive: true },
      select: { id: true },
    })
    if (!location) {
      return NextResponse.json({ error: "Location not found" }, { status: 404 })
    }
  }

  if (isBackupStripeRequestedForStudio(studio)) {
    return NextResponse.json({
      customerSavedMethodCheckout: false,
      provider: null,
    })
  }

  const currency = normalizeCurrencyCode(
    request.nextUrl.searchParams.get("currency") || studio.stripeCurrency
  )
  try {
    const route = await resolvePaymentRouteFromDatabase({
      studioId: studio.id,
      locationId,
      currency,
      purpose: "ON_SESSION",
      environment: paymentProviderRuntimeEnvironment(),
    })
    const savedMethodRoute = await resolvePaymentRouteFromDatabase({
      studioId: studio.id,
      locationId,
      currency,
      purpose: "SAVED_METHOD_SETUP",
      environment: paymentProviderRuntimeEnvironment(),
    })
    return NextResponse.json({
      customerSavedMethodCheckout:
        route.providerAccountId === savedMethodRoute.providerAccountId &&
        route.provider === savedMethodRoute.provider &&
        providerSupportsCustomerSavedMethodCheckout(route.provider),
      provider: route.provider,
    })
  } catch {
    return NextResponse.json({
      customerSavedMethodCheckout: false,
      provider: null,
    })
  }
}
