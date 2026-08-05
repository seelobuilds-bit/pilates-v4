import type { NextRequest } from "next/server"
import { providerAccountApi } from "@/lib/payments/provider-account-route-runtime"

export const dynamic = "force-dynamic"

type RouteContext = { params: Promise<{ accountId: string }> }

export async function DELETE(_request: NextRequest, context: RouteContext) {
  const { accountId } = await context.params
  return providerAccountApi.disable(accountId)
}
