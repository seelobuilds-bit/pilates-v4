import { NextRequest, NextResponse } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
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
    if (body?.applyToAllPaymentFunctions !== true) {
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
    const routes = await activateStudioPaymentAccountRoutes({
      studioId: auth.studioId,
      userId: auth.userId,
      providerAccountId: body.providerAccountId.trim(),
      locationId: optionalId(body.locationId),
      currency: normalizePaymentCurrency(body.currency),
      environment,
    })
    return NextResponse.json({ routes }, { status: 201 })
  } catch (error) {
    return routeError(error)
  }
}
