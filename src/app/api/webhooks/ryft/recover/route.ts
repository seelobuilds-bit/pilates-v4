import { after, NextRequest, NextResponse } from "next/server"
import { hasAutomationWorkerAccess } from "@/lib/automation-worker-auth"
import { db } from "@/lib/db"
import { isRyftEnabled } from "@/lib/ryft/config"
import { createRyftClient } from "@/lib/ryft/client"
import { parseRyftWebhookEvent, RYFT_PLATFORM_ACCOUNT_SCOPE } from "@/lib/ryft-webhook-event"
import { ingestRyftWebhookEvent, processRyftWebhookBatch } from "@/lib/ryft-webhook-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function boundedInteger(value: unknown, fallback: number, maximum: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(maximum, Math.max(1, Math.floor(value)))
    : fallback
}

export async function POST(request: NextRequest) {
  const auth = hasAutomationWorkerAccess(request)
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })
  if (!isRyftEnabled()) {
    return NextResponse.json({ success: true, skipped: true, reason: "RYFT_DISABLED" })
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const requestedRecordIds = Array.isArray(body.accountRecordIds)
      ? body.accountRecordIds.filter((id): id is string => typeof id === "string").slice(0, 10)
      : []
    const includePlatform = body.includePlatform !== false
    const eventLimit = boundedInteger(body.eventLimit, 50, 50)
    const rotateAccounts = body.rotateAccounts === true && requestedRecordIds.length === 0
    const accountWhere = {
      provider: "RYFT" as const,
      disabledAt: null,
      providerAccountId: { startsWith: "ac_" },
      ...(requestedRecordIds.length ? { id: { in: requestedRecordIds } } : {}),
    }
    const eligibleAccountCount = rotateAccounts
      ? await db.paymentAccount.count({ where: accountWhere })
      : null
    const accountPageCount = Math.max(1, Math.ceil((eligibleAccountCount || 0) / 10))
    const accountPage = rotateAccounts
      ? Math.floor(Date.now() / (10 * 60 * 1_000)) % accountPageCount
      : 0
    const accountOffset = accountPage * 10

    const accounts = await db.paymentAccount.findMany({
      where: accountWhere,
      select: { id: true, providerAccountId: true },
      orderBy: { createdAt: "asc" },
      skip: accountOffset,
      take: 10,
    })
    if (requestedRecordIds.length && accounts.length !== new Set(requestedRecordIds).size) {
      return NextResponse.json({ error: "One or more Ryft accounts were not found" }, { status: 404 })
    }

    const scopes = [
      ...(includePlatform ? [RYFT_PLATFORM_ACCOUNT_SCOPE] : []),
      ...accounts.map((account) => account.providerAccountId),
    ]
    const client = createRyftClient()
    let inserted = 0
    let duplicates = 0
    let fetched = 0

    for (const [scopeIndex, scope] of scopes.entries()) {
      const response = await client.events.list(
        // The Events API only supports direction + limit. Fetch the newest
        // window; the durable inbox reorders it chronologically for projection.
        { ascending: false, limit: eventLimit },
        scope === RYFT_PLATFORM_ACCOUNT_SCOPE ? {} : { accountId: scope },
      )
      for (const item of response.items || []) {
        const normalized =
          scope !== RYFT_PLATFORM_ACCOUNT_SCOPE && !item.accountId
            ? { ...item, accountId: scope }
            : item
        const event = parseRyftWebhookEvent(JSON.stringify(normalized))
        const result = await ingestRyftWebhookEvent({ event, requestId: "events-api-recovery" })
        fetched += 1
        if (result.duplicate) duplicates += 1
        else inserted += 1
      }
      // Keep recovery below the documented five requests/second sandbox
      // ceiling without relying on 429 retries for normal operation.
      if (scopeIndex < scopes.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
    }

    // Drain the durable inbox even when every provider event was already
    // present. A prior deployment may have left RETRYABLE_FAILED rows whose
    // projection bug is now fixed; limiting work to newly inserted rows would
    // leave those events blocking activation indefinitely on preview systems
    // where the normal automation cron does not run.
    after(async () => {
      try {
        await processRyftWebhookBatch({ limit: 50 })
      } catch (error) {
        console.error("Deferred recovered Ryft event processing failed", error)
      }
    })

    return NextResponse.json({
      success: true,
      scopes: scopes.length,
      accountOffset,
      eligibleAccountCount,
      fetched,
      inserted,
      duplicates,
      projectionScheduled: true,
      note: "Ryft Events API recovery fetched the most recent window per requested scope; the durable inbox projects it oldest-first.",
    })
  } catch (error) {
    console.error("Ryft event recovery failed", error)
    return NextResponse.json({ error: "Ryft event recovery failed" }, { status: 500 })
  }
}
