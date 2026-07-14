import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import {
  listStudioRyftAccounts,
  serializeRyftPaymentAccount,
} from "@/lib/ryft-account-service"
import {
  parseRyftAccountRequestBody,
  provisionRyftAccountAndPortalLink,
  ryftAccountRouteError,
} from "@/lib/ryft-account-route"
import { isRyftEnabled } from "@/lib/ryft/config"

type RouteContext = { params: Promise<{ studioId: string }> }

async function isHqAdmin() {
  const session = await getSession()
  return session?.user?.role === "HQ_ADMIN"
}

export async function GET(_request: NextRequest, context: RouteContext) {
  if (!(await isHqAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const { studioId } = await context.params
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      id: true,
      name: true,
      subdomain: true,
      paymentProvider: true,
      paymentProviderUpdatedAt: true,
      locations: { select: { id: true, name: true }, orderBy: { name: "asc" } },
    },
  })
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  const accounts = await listStudioRyftAccounts(studioId)
  return NextResponse.json(
    {
      configured: isRyftEnabled(),
      studio: {
        ...studio,
        paymentProviderUpdatedAt: studio.paymentProviderUpdatedAt?.toISOString() || null,
      },
      accounts: accounts.map(serializeRyftPaymentAccount),
    },
    { headers: { "Cache-Control": "no-store" } },
  )
}

export async function POST(request: NextRequest, context: RouteContext) {
  if (!(await isHqAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!isRyftEnabled()) return NextResponse.json({ error: "Ryft is not enabled" }, { status: 503 })
  const { studioId } = await context.params

  try {
    const body = parseRyftAccountRequestBody(await request.json())
    const result = await provisionRyftAccountAndPortalLink({
      studioId,
      body,
      returnPath: `/hq/studios/${encodeURIComponent(studioId)}?tab=onboarding&ryft=return`,
    })
    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    return ryftAccountRouteError(error, "Failed to create Ryft account")
  }
}
