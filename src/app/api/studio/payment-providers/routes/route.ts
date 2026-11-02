import { NextRequest, NextResponse } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
  activateStudioOneOffPaymentAccountRoute,
  activateStudioPaymentAccountRoutes,
  assertPaymentRouteRuntimeEnvironment,
  listStudioPaymentRoutes,
  parsePaymentProviderEnvironment,
} from "@/lib/payments/payment-routing-service"
import { PaymentRouteResolutionError } from "@/lib/payments/payment-routing"
import { normalizePaymentCurrency } from "@/lib/payments/provider-types"
import { paymentProviderRuntimeEnvironment } from "@/lib/payments/provider-platform-runtime"

export const dynamic = "force-dynamic"

function optionalId(value: unknown) {
  if (value === null || value === undefined || value === "") return null
  if (typeof value !== "string" || !value.trim() || value.length > 200) {
    throw new Error("Location ID is invalid")
  }
  return value.trim()
}

function routeError(error: unknown) {
  if (error instanceof PaymentRouteResolutionError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
  }
  return NextResponse.json({ error: "Unable to configure the payment route" }, { status: 500 })
}

export async function GET() {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const routes = await listStudioPaymentRoutes(auth.studioId)
  return NextResponse.json(
    { routes, runtimeEnvironment: paymentProviderRuntimeEnvironment() },
    { headers: { "Cache-Control": "no-store" } }
  )
}

export async function POST(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  try {
    const body = await request.json()
    if (typeof body?.providerAccountId !== "string" || !body.providerAccountId.trim()) {
      return NextResponse.json({ error: "Payment provider account is required" }, { status: 400 })
    }
    // "One-off payments only" is for an account that cannot save cards yet
    // (SumUp before it approves saved cards): it takes every payment at the
    // location, and memberships are sold one paid period at a time.
    const oneOffOnly = body?.paymentFunctions === "ONE_OFF_ONLY"
    if (body?.applyToAllPaymentFunctions !== true && !oneOffOnly) {
      return NextResponse.json(
        {
          error:
            "Choose one processor account for the location. Checkout, saved cards, and renewals are always configured together.",
        },
        { status: 400 }
      )
    }
    const environment = parsePaymentProviderEnvironment(body.environment)
    assertPaymentRouteRuntimeEnvironment({
      requested: environment,
      runtime: paymentProviderRuntimeEnvironment(),
    })
    const activation = {
      studioId: auth.studioId,
      userId: auth.userId,
      providerAccountId: body.providerAccountId.trim(),
      locationId: optionalId(body.locationId),
      currency: normalizePaymentCurrency(body.currency),
      environment,
    }
    const routes = oneOffOnly
      ? [await activateStudioOneOffPaymentAccountRoute(activation)]
      : await activateStudioPaymentAccountRoutes(activation)
    return NextResponse.json({ routes }, { status: 201 })
  } catch (error) {
    return routeError(error)
  }
}
