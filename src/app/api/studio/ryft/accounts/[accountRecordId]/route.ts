import { NextRequest, NextResponse } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
  activateStudioRyftProvider,
  getOwnedRyftAccount,
  serializeRyftPaymentAccount,
  syncRyftAccount,
  updateRyftAccountRouting,
} from "@/lib/ryft-account-service"
import { ryftAccountRouteError } from "@/lib/ryft-account-route"
import { createRyftClient } from "@/lib/ryft/client"
import { parseRyftWebhookEvent } from "@/lib/ryft-webhook-event"
import {
  ingestRyftWebhookEvent,
  processRyftWebhookBatch,
  replayRyftWebhookEvent,
} from "@/lib/ryft-webhook-store"

type RouteContext = { params: Promise<{ accountRecordId: string }> }

async function requireOwnedAccount(studioId: string, accountRecordId: string) {
  const account = await getOwnedRyftAccount(studioId, accountRecordId)
  return account || null
}

async function recoverHostedPayoutMethodEvents(account: {
  providerAccountId: string
}) {
  const client = createRyftClient()
  const response = await client.events.list(
    { ascending: false, limit: 50 },
    { accountId: account.providerAccountId },
  )
  const events = (response.items || [])
    .filter((item) => item.eventType.startsWith("PayoutMethod."))
    .map((item) => {
      if (item.accountId && item.accountId !== account.providerAccountId) {
        throw new Error("Ryft Events API returned a payout method for another account")
      }
      return parseRyftWebhookEvent(JSON.stringify({
        ...item,
        accountId: item.accountId || account.providerAccountId,
      }))
    })
    .sort((left, right) => left.createdTimestamp - right.createdTimestamp)
    .slice(-10)

  let inserted = 0
  let duplicates = 0
  let processed = 0
  let deferred = 0
  for (const [index, event] of events.entries()) {
    const ingestion = await ingestRyftWebhookEvent({
      event,
      requestId: "owner-account-status-recovery",
    })
    if (ingestion.duplicate) {
      duplicates += 1
      if (ingestion.event.status === "PROCESSING") {
        // Do not clear another worker's active lease. A later status check can
        // recover the event if that worker ultimately fails.
        deferred += 1
        continue
      }
      if (ingestion.event.status !== "PROCESSED") {
        await replayRyftWebhookEvent(ingestion.event.id)
      }
    } else {
      inserted += 1
    }
    const projection = await processRyftWebhookBatch({
      limit: 1,
      providerEventId: event.id,
    })
    processed += projection.processed
    if (projection.retryableFailed > 0 || projection.deadLettered > 0) {
      throw new Error(`Ryft payout event ${event.id} could not be projected`)
    }
    if (index < events.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
  return { fetched: events.length, inserted, duplicates, processed, deferred }
}

export async function GET(_request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { accountRecordId } = await context.params
  const account = await requireOwnedAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Ryft account not found" }, { status: 404 })
  return NextResponse.json(
    { account: serializeRyftPaymentAccount(account) },
    { headers: { "Cache-Control": "no-store" } },
  )
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { accountRecordId } = await context.params
  const account = await requireOwnedAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Ryft account not found" }, { status: 404 })

  try {
    const body = (await request.json()) as Record<string, unknown>
    const updated = await updateRyftAccountRouting({
      account,
      label: typeof body.label === "string" ? body.label : undefined,
      locationId:
        body.locationId === null ? null : typeof body.locationId === "string" ? body.locationId : undefined,
      currency: typeof body.currency === "string" ? body.currency : undefined,
      isDefault: typeof body.isDefault === "boolean" ? body.isDefault : undefined,
    })
    return NextResponse.json({ account: serializeRyftPaymentAccount(updated) })
  } catch (error) {
    return ryftAccountRouteError(error, "Failed to update Ryft account")
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { accountRecordId } = await context.params
  const account = await requireOwnedAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Ryft account not found" }, { status: 404 })

  try {
    const body = await request.json().catch(() => ({}))
    const action = body && typeof body === "object" && "action" in body ? body.action : "sync"
    if (action !== "sync" && action !== "activate") {
      return NextResponse.json({ error: "Unsupported action" }, { status: 400 })
    }
    let payoutEventRecovery = null
    let payoutEventRecoveryWarning: string | null = null
    try {
      // The Hosted payout-method list API is forbidden to the Main Account.
      // The owner-triggered status action recovers the account-scoped webhook
      // history instead, then runs the same durable projection as live events.
      payoutEventRecovery = await recoverHostedPayoutMethodEvents(account)
    } catch (error) {
      console.error("Failed to recover Ryft payout-method events during owner sync", {
        paymentAccountId: account.id,
        error,
      })
      payoutEventRecoveryWarning =
        "Ryft account details were refreshed, but payout event history could not be recovered. Try Check status again."
    }
    const refreshedAccount = await requireOwnedAccount(auth.studioId, accountRecordId)
    if (!refreshedAccount) {
      return NextResponse.json({ error: "Ryft account not found" }, { status: 404 })
    }
    const synced = await syncRyftAccount(refreshedAccount)
    if (action === "activate") await activateStudioRyftProvider(synced)
    return NextResponse.json({
      account: serializeRyftPaymentAccount(synced),
      activated: action === "activate",
      payoutEventRecovery,
      payoutEventRecoveryWarning,
    })
  } catch (error) {
    return ryftAccountRouteError(error, "Failed to sync Ryft account")
  }
}
