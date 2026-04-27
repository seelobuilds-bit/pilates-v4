import { NextRequest, NextResponse } from "next/server"
import {
  getInstagramWebhookVerifyToken,
  processInstagramWebhookPayload,
  validateInstagramWebhookSignature,
} from "@/lib/social/instagram-webhooks"

export async function GET(request: NextRequest) {
  const mode = request.nextUrl.searchParams.get("hub.mode")
  const verifyToken = request.nextUrl.searchParams.get("hub.verify_token")
  const challenge = request.nextUrl.searchParams.get("hub.challenge")

  if (mode !== "subscribe" || !challenge) {
    return NextResponse.json({ error: "Invalid webhook verification request" }, { status: 400 })
  }

  if (!getInstagramWebhookVerifyToken()) {
    return NextResponse.json({ error: "Missing SOCIAL_INSTAGRAM_WEBHOOK_VERIFY_TOKEN" }, { status: 503 })
  }

  if (verifyToken !== getInstagramWebhookVerifyToken()) {
    return NextResponse.json({ error: "Invalid webhook verify token" }, { status: 403 })
  }

  return new NextResponse(challenge, { status: 200 })
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text()
  const signatureHeader = request.headers.get("x-hub-signature-256")

  if (!validateInstagramWebhookSignature(signatureHeader, rawBody)) {
    return NextResponse.json({ error: "Invalid Instagram webhook signature" }, { status: 401 })
  }

  try {
    const payload = JSON.parse(rawBody) as Parameters<typeof processInstagramWebhookPayload>[0]
    const result = await processInstagramWebhookPayload(payload)
    return NextResponse.json(result)
  } catch (error) {
    console.error("Failed to process Instagram webhook:", error)
    return NextResponse.json({ error: "Failed to process Instagram webhook" }, { status: 500 })
  }
}
