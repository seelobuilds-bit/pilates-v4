import { after, NextRequest, NextResponse } from "next/server"
import { getRyftWebhookSecrets } from "@/lib/ryft/config"
import { parseRyftWebhookEvent } from "@/lib/ryft-webhook-event"
import { verifyRyftWebhookSignature } from "@/lib/ryft-webhook-signature"
import { ingestRyftWebhookEvent, processRyftWebhookBatch } from "@/lib/ryft-webhook-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: NextRequest) {
  const rawBody = await request.text()
  const signature = request.headers.get("signature")

  let secrets: readonly string[]
  try {
    secrets = getRyftWebhookSecrets({ required: true })
  } catch (error) {
    console.error("Ryft webhook secrets are not configured", error)
    return NextResponse.json({ error: "Webhook endpoint is not configured" }, { status: 503 })
  }

  if (!verifyRyftWebhookSignature({ rawBody, signature, secrets })) {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 })
  }

  let event
  try {
    event = parseRyftWebhookEvent(rawBody)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid webhook payload" },
      { status: 400 },
    )
  }

  try {
    const stored = await ingestRyftWebhookEvent({
      event,
      signature,
      requestId: request.headers.get("x-request-id") || request.headers.get("x-ryft-request-id"),
    })

    if (!stored.duplicate) {
      after(async () => {
        try {
          await processRyftWebhookBatch({ providerEventId: event.id, limit: 1 })
        } catch (error) {
          console.error("Deferred Ryft webhook processing failed", {
            providerEventId: event.id,
            error,
          })
        }
      })
    }

    return NextResponse.json(
      { accepted: true, duplicate: stored.duplicate, eventId: event.id },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    )
  } catch (error) {
    console.error("Failed to persist Ryft webhook before acknowledgement", {
      providerEventId: event.id,
      error,
    })
    return NextResponse.json({ error: "Webhook could not be persisted" }, { status: 500 })
  }
}
