import { NextRequest, NextResponse } from "next/server"
import { isRyftEnabled } from "@/lib/ryft/config"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

function hasCronAccess(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  return Boolean(secret) && request.headers.get("authorization") === `Bearer ${secret}`
}

/**
 * Backstop webhook delivery with Ryft's Events API. The recovery endpoint
 * performs bounded provider reads and durable ingestion; the five-minute
 * automation worker remains responsible for retrying projection failures.
 */
export async function GET(request: NextRequest) {
  if (!hasCronAccess(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  if (!isRyftEnabled()) {
    return NextResponse.json({ success: true, skipped: true, reason: "RYFT_DISABLED" })
  }

  const workerSecret = process.env.AUTOMATION_WORKER_SECRET
  if (!workerSecret) {
    return NextResponse.json(
      { error: "AUTOMATION_WORKER_SECRET is not configured" },
      { status: 500 }
    )
  }

  try {
    const response = await fetch(`${request.nextUrl.origin}/api/webhooks/ryft/recover`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-automation-secret": workerSecret,
      },
      body: JSON.stringify({ eventLimit: 50, rotateAccounts: true }),
      cache: "no-store",
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      return NextResponse.json(
        { error: payload?.error || "Ryft event recovery failed" },
        { status: response.status }
      )
    }
    return NextResponse.json(payload)
  } catch (error) {
    console.error("Ryft recovery cron failed", error)
    return NextResponse.json({ error: "Ryft event recovery failed" }, { status: 500 })
  }
}
