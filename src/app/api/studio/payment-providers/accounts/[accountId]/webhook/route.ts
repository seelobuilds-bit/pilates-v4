import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ accountId: string }> }
) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { accountId } = await params
  const account = await db.paymentProviderAccount.findFirst({
    where: { id: accountId, studioId: auth.studioId },
    select: {
      id: true,
      provider: true,
      status: true,
      webhookEndpoints: {
        where: { externalEndpointId: "current-platform" },
        take: 1,
        select: {
          id: true,
          status: true,
          secretVersion: true,
          lastVerifiedAt: true,
        },
      },
    },
  })
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 })
  const base = process.env.PAYMENT_PROVIDER_WEBHOOK_BASE_URL
  if (!base) {
    return NextResponse.json(
      { error: "Payment webhook base URL is not configured" },
      { status: 503 }
    )
  }
  let url: URL
  try {
    url = new URL(
      `/api/payments/webhooks/${account.provider}/${encodeURIComponent(account.id)}`,
      base
    )
  } catch {
    return NextResponse.json(
      { error: "Payment webhook base URL is invalid" },
      { status: 503 }
    )
  }
  if (url.protocol !== "https:") {
    return NextResponse.json(
      { error: "Payment webhook base URL must be HTTPS" },
      { status: 503 }
    )
  }
  return NextResponse.json({
    provider: account.provider,
    accountId: account.id,
    accountStatus: account.status,
    url: url.toString(),
    endpoint: account.webhookEndpoints[0] || null,
  })
}
