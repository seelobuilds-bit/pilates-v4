import { NextRequest, NextResponse } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { getOwnedRyftAccount } from "@/lib/ryft-account-service"
import { createRyftClient } from "@/lib/ryft/client"
import { isValidRyftAccountId } from "@/lib/ryft-account-state"

type RouteContext = { params: Promise<{ accountRecordId: string }> }

export const dynamic = "force-dynamic"

export async function GET(_request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const { accountRecordId } = await context.params
  const account = await getOwnedRyftAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Ryft account not found" }, { status: 404 })
  if (!isValidRyftAccountId(account.providerAccountId)) {
    return NextResponse.json({ error: "Ryft account is not provisioned" }, { status: 409 })
  }

  try {
    const client = createRyftClient()
    const [balances, payouts, payoutMethods] = await Promise.all([
      client.balances.list({}, { accountId: account.providerAccountId }),
      client.payouts.list(account.providerAccountId, { limit: 25 }),
      client.accountPayoutMethods.list(account.providerAccountId),
    ])
    return NextResponse.json(
      {
        accountId: account.providerAccountId,
        balances: balances.items || [],
        payouts: payouts.payouts || [],
        payoutMethods: payoutMethods.items || [],
        payoutManagement: "HOSTED_PORTAL",
      },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (error) {
    console.error("Failed to load Ryft account finance summary", {
      paymentAccountId: account.id,
      error,
    })
    return NextResponse.json({ error: "Failed to load Ryft balances and payouts" }, { status: 502 })
  }
}
