import { NextRequest, NextResponse } from "next/server"
import { applyTextStatusReport, verifyStudioTwilioRequest } from "@/lib/texts/inbound"

// Twilio's delivery reports for a studio's texts (queued, sent, delivered, failed...).

export async function POST(request: NextRequest) {
  const studioId = request.nextUrl.searchParams.get("studio")?.trim() || ""
  if (!/^[a-z0-9_]{10,64}$/i.test(studioId)) return NextResponse.json({ error: "Unknown studio" }, { status: 404 })

  const formData = await request.formData()
  const form: Record<string, string> = {}
  for (const [key, value] of formData.entries()) form[key] = String(value)

  const verified = await verifyStudioTwilioRequest({
    studioId,
    signature: request.headers.get("x-twilio-signature"),
    requestUrl: request.url,
    kind: "status",
    form,
  })
  if (!verified) return NextResponse.json({ error: "Invalid signature" }, { status: 401 })

  await applyTextStatusReport(studioId, {
    messageSid: form.MessageSid || form.SmsSid || "",
    status: form.MessageStatus || form.SmsStatus || "",
    errorCode: form.ErrorCode || null,
  })
  return new NextResponse(null, { status: 204 })
}
