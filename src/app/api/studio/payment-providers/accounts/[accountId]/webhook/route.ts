import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { getPaymentProviderExecutionResolver } from "@/lib/payments/provider-platform-runtime"

function webhookUrlFor(account: { id: string; provider: string }) {
  const base = process.env.PAYMENT_PROVIDER_WEBHOOK_BASE_URL
  if (!base) {
    return { error: "Payment webhook base URL is not configured" } as const
  }
  let url: URL
  try {
    url = new URL(
      `/api/payments/webhooks/${account.provider}/${encodeURIComponent(account.id)}`,
      base
    )
  } catch {
    return { error: "Payment webhook base URL is invalid" } as const
  }
  if (url.protocol !== "https:") {
    return { error: "Payment webhook base URL must be HTTPS" } as const
  }
  return { url } as const
}

const ENDPOINT_SELECT = {
  where: { externalEndpointId: "current-platform" },
  take: 1,
  select: {
    id: true,
    status: true,
    secretVersion: true,
    lastVerifiedAt: true,
  },
} as const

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
      webhookEndpoints: ENDPOINT_SELECT,
    },
  })
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 })
  const webhook = webhookUrlFor(account)
  if ("error" in webhook) {
    return NextResponse.json({ error: webhook.error }, { status: 503 })
  }
  return NextResponse.json({
    provider: account.provider,
    accountId: account.id,
    accountStatus: account.status,
    url: webhook.url.toString(),
    endpoint: account.webhookEndpoints[0] || null,
  })
}

// Connection check for processors that cannot send a test notification from
// their own dashboard (SumUp). It creates a checkout nobody pays and delivers
// its notification to the public webhook URL, where it is verified exactly like
// a processor-sent one. Nothing is charged and no route or payment changes.
export async function POST(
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
      defaultCurrency: true,
      webhookEndpoints: ENDPOINT_SELECT,
    },
  })
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 })
  if (account.status !== "ACTIVE") {
    return NextResponse.json(
      { error: "Only an active account can be checked." },
      { status: 409 }
    )
  }
  if (account.webhookEndpoints[0]?.lastVerifiedAt) {
    return NextResponse.json({ verified: true })
  }
  const webhook = webhookUrlFor(account)
  if ("error" in webhook) {
    return NextResponse.json({ error: webhook.error }, { status: 503 })
  }

  let rawBody: string
  try {
    const execution = await getPaymentProviderExecutionResolver().resolve({
      providerAccountId: account.id,
      expectedStudioId: auth.studioId,
      purpose: "WEBHOOK",
    })
    if (!execution.adapter.createWebhookConnectionCheck) {
      return NextResponse.json(
        { error: "This processor sends its own test notifications. Use its dashboard instead." },
        { status: 422 }
      )
    }
    ;({ rawBody } = await execution.adapter.createWebhookConnectionCheck(
      execution.context,
      { currency: account.defaultCurrency || "eur" }
    ))
  } catch {
    // Never echo processor errors: they can contain request details.
    return NextResponse.json(
      { error: "The processor did not accept the connection check. Revalidate the account and try again." },
      { status: 502 }
    )
  }

  const delivered = await fetch(webhook.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: rawBody,
    cache: "no-store",
  }).catch(() => null)
  if (!delivered?.ok) {
    return NextResponse.json(
      { error: "Current's payment notification address did not accept the check." },
      { status: 502 }
    )
  }
  const endpoint = await db.providerWebhookEndpoint.findFirst({
    where: { providerAccountId: account.id, externalEndpointId: "current-platform" },
    select: { lastVerifiedAt: true },
  })
  return NextResponse.json({ verified: Boolean(endpoint?.lastVerifiedAt) })
}
