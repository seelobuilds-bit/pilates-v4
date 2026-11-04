import { NextRequest, NextResponse } from "next/server"
import { deauthorizeInstagramUser } from "@/lib/social/instagram-account-admin"
import { metaCallbackSecrets, parseMetaSignedRequest } from "@/lib/social/meta-signed-request"

// Meta's "Deauthorize callback URL" (Instagram > API setup with Instagram login > Business login
// settings). Meta posts here when someone removes CURRENT from their Instagram account. Their saved
// login is wiped and the connection is shown as disconnected until the studio connects again.

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null)
  const signedRequest = form?.get("signed_request")
  const parsed = parseMetaSignedRequest(typeof signedRequest === "string" ? signedRequest : null, metaCallbackSecrets())
  if (!parsed.ok) {
    console.warn("[instagram-deauthorize] Refused a callback", { reason: parsed.reason })
    return NextResponse.json({ error: "Invalid signed_request" }, { status: parsed.reason === "no_secret" ? 503 : 400 })
  }

  try {
    const result = await deauthorizeInstagramUser(parsed.payload.user_id)
    console.info("[instagram-deauthorize] Instagram login removed", { connections: result.updated })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[instagram-deauthorize] Failed", error)
    return NextResponse.json({ error: "Could not process the request" }, { status: 500 })
  }
}
