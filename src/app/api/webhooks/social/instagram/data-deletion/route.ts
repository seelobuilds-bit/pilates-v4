import { NextRequest, NextResponse } from "next/server"
import { deleteInstagramUserData } from "@/lib/social/instagram-account-admin"
import {
  createDeletionConfirmationCode,
  deletionCodeSecret,
  metaCallbackSecrets,
  parseMetaSignedRequest,
} from "@/lib/social/meta-signed-request"
import { getAppBaseUrl } from "@/lib/studio-links"

// Meta's "Data deletion request URL" (Instagram > API setup with Instagram login > Business login
// settings). Meta posts here when someone asks for the data CURRENT holds about their Instagram
// account to be deleted. Everything is deleted straight away; Meta shows the person the returned
// confirmation code and the status page link.

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null)
  const signedRequest = form?.get("signed_request")
  const parsed = parseMetaSignedRequest(typeof signedRequest === "string" ? signedRequest : null, metaCallbackSecrets())
  if (!parsed.ok) {
    console.warn("[instagram-data-deletion] Refused a callback", { reason: parsed.reason })
    return NextResponse.json({ error: "Invalid signed_request" }, { status: parsed.reason === "no_secret" ? 503 : 400 })
  }

  const secret = deletionCodeSecret()
  if (!secret) {
    return NextResponse.json({ error: "Data deletion is not configured" }, { status: 503 })
  }

  try {
    const handledAt = new Date()
    const result = await deleteInstagramUserData(parsed.payload.user_id)
    const confirmationCode = createDeletionConfirmationCode({ handledAt, removed: result.removed, secret })
    const url = new URL("/data-deletion/instagram", getAppBaseUrl(request.nextUrl.origin))
    url.searchParams.set("code", confirmationCode)
    console.info("[instagram-data-deletion] Instagram data deleted", { connections: result.removed, confirmationCode })
    return NextResponse.json({ url: url.toString(), confirmation_code: confirmationCode })
  } catch (error) {
    console.error("[instagram-data-deletion] Failed", error)
    return NextResponse.json({ error: "Could not process the request" }, { status: 500 })
  }
}
