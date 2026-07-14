import { NextRequest, NextResponse } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { getOwnedRyftAccount } from "@/lib/ryft-account-service"
import { createRyftClient } from "@/lib/ryft/client"
import {
  canListRyftAccountPayoutMethods,
  isValidRyftAccountId,
  resolveRyftAccountOnboardingFlow,
} from "@/lib/ryft-account-state"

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
    // Hosted Sub-Account payout methods are owned by the Sub-Account holder in
    // the Ryft Portal and cannot be listed by the Main Account. Fetch the
    // Account first so we only call that API for an explicit NonHosted flow.
    const remoteAccount = await client.accounts.get(account.providerAccountId)
    const localOnboardingFlow =
      account.metadata &&
      typeof account.metadata === "object" &&
      !Array.isArray(account.metadata) &&
      "onboardingFlow" in account.metadata
        ? account.metadata.onboardingFlow
        : null
    const onboardingFlow = resolveRyftAccountOnboardingFlow(
      remoteAccount,
      localOnboardingFlow,
    )
    const canListPayoutMethods = canListRyftAccountPayoutMethods(
      remoteAccount,
      localOnboardingFlow,
    )
    const balances = await client.balances.list(
      {},
      { accountId: account.providerAccountId },
    )
    // Hosted payout creation and management are Portal-only. Do not assume the
    // Main Account can list either payouts or payout methods for that flow.
    const [payouts, payoutMethods] = canListPayoutMethods
      ? await Promise.all([
          client.payouts.list(account.providerAccountId, { limit: 25 }),
          client.accountPayoutMethods.list(account.providerAccountId),
        ])
      : [null, null]
    return NextResponse.json(
      {
        accountId: account.providerAccountId,
        onboardingFlow,
        balances: balances.items || [],
        payouts: payouts?.payouts || null,
        payoutMethods: payoutMethods?.items || null,
        payoutMethodAccess: canListPayoutMethods
          ? "MAIN_ACCOUNT_API"
          : onboardingFlow === "Hosted"
            ? "HOSTED_PORTAL_ONLY"
            : "UNAVAILABLE_UNKNOWN_FLOW",
        payoutReadiness: account.payoutsEnabled ? "KNOWN_READY" : "UNKNOWN_OR_INCOMPLETE",
        payoutManagement: canListPayoutMethods
          ? "MAIN_ACCOUNT_API"
          : onboardingFlow === "Hosted"
            ? "HOSTED_PORTAL"
            : "UNAVAILABLE_UNKNOWN_FLOW",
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
