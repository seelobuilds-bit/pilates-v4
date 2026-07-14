import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import {
  createRyftPortalLink,
  getApplicationBaseUrl,
  getOwnedRyftAccount,
} from "@/lib/ryft-account-service"
import { ryftAccountRouteError } from "@/lib/ryft-account-route"

type RouteContext = { params: Promise<{ studioId: string; accountRecordId: string }> }

export async function POST(_request: NextRequest, context: RouteContext) {
  const session = await getSession()
  if (session?.user?.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { studioId, accountRecordId } = await context.params
  const account = await getOwnedRyftAccount(studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Ryft account not found" }, { status: 404 })

  try {
    const returnUrl = new URL(`/hq/studios/${encodeURIComponent(studioId)}`, getApplicationBaseUrl())
    returnUrl.searchParams.set("tab", "onboarding")
    returnUrl.searchParams.set("ryft", "return")
    returnUrl.searchParams.set("paymentAccount", account.id)
    const link = await createRyftPortalLink({ account, redirectUrl: returnUrl.toString() })
    return NextResponse.json({
      url: link.url,
      expiresAt: link.expiresTimestamp
        ? new Date(link.expiresTimestamp * 1000).toISOString()
        : null,
      mode: link.mode,
      accountId: account.providerAccountId,
    })
  } catch (error) {
    return ryftAccountRouteError(error, "Failed to create Ryft portal link")
  }
}
