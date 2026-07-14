import { NextRequest, NextResponse } from "next/server"
import { hasAutomationWorkerAccess } from "@/lib/automation-worker-auth"
import {
  processRyftWebhookBatch,
  replayRyftWebhookEvent,
} from "@/lib/ryft-webhook-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: NextRequest) {
  const auth = hasAutomationWorkerAccess(request)
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const replayEventId = typeof body.replayEventId === "string" ? body.replayEventId : null
    if (replayEventId) {
      const replayed = await replayRyftWebhookEvent(replayEventId)
      if (!replayed) return NextResponse.json({ error: "Ryft webhook event not found" }, { status: 404 })
    }

    const requestedLimit = typeof body.limit === "number" ? body.limit : 20
    const providerEventId = typeof body.providerEventId === "string" ? body.providerEventId : undefined
    const summary = await processRyftWebhookBatch({
      limit: requestedLimit,
      providerEventId,
    })
    return NextResponse.json({ success: true, replayed: Boolean(replayEventId), ...summary })
  } catch (error) {
    console.error("Ryft webhook worker failed", error)
    return NextResponse.json({ error: "Ryft webhook worker failed" }, { status: 500 })
  }
}
