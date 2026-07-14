import { NextRequest, NextResponse } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
  createRyftPortalLink,
  getApplicationBaseUrl,
  getOwnedRyftAccount,
} from "@/lib/ryft-account-service"
import { ryftAccountRouteError } from "@/lib/ryft-account-route"

type RouteContext = { params: Promise<{ accountRecordId: string }> }

export async function POST(_request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { accountRecordId } = await context.params
  const account = await getOwnedRyftAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Ryft account not found" }, { status: 404 })

  try {
    const returnUrl = new URL("/studio/payments/ryft", getApplicationBaseUrl())
    returnUrl.searchParams.set("onboarding", "return")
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
