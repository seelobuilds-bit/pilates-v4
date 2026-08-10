import { NextResponse } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { PaymentRouteResolutionError } from "@/lib/payments/payment-routing"
import { retireStudioPaymentAccountRoutes } from "@/lib/payments/payment-routing-service"

type RouteContext = { params: Promise<{ routeId: string }> }

export async function DELETE(_request: Request, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { routeId } = await context.params
  try {
    const routes = await retireStudioPaymentAccountRoutes({
      studioId: auth.studioId,
      userId: auth.userId,
      routeId,
    })
    return NextResponse.json({ routes })
  } catch (error) {
    if (error instanceof PaymentRouteResolutionError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 404 })
    }
    return NextResponse.json({ error: "Unable to retire the payment route" }, { status: 500 })
  }
}
