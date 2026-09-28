import { NextRequest, NextResponse } from "next/server"
import { validateRequest } from "twilio"
import { db } from "@/lib/db"
import { cancelPendingAutomationJobsForReply } from "@/lib/automation-jobs"
import { applyTextReplyKeyword, findStudioClientsByTextNumber, verifyStudioTwilioRequest } from "@/lib/texts/inbound"
import { maskTextNumber } from "@/lib/texts/phone-numbers"

const SMS_OPT_OUT_KEYWORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"])

function twiml(message = "") {
  const body = message ? `<Message>${escapeXml(message)}</Message>` : ""
  return new NextResponse(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, {
    headers: {
      "content-type": "application/xml",
      "cache-control": "no-store",
    },
  })
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function phoneCandidates(value: string | null | undefined) {
  const raw = value?.trim()
  if (!raw) return []

  const compact = raw.replace(/[^\d+]/g, "")
  const digits = raw.replace(/\D/g, "")
  return Array.from(new Set([raw, compact, digits ? `+${digits}` : "", digits].filter(Boolean)))
}

function isSmsOptOut(body: string | null | undefined) {
  const normalized = (body || "").trim().toUpperCase()
  return SMS_OPT_OUT_KEYWORDS.has(normalized)
}

async function validateTwilioWebhook(
  request: NextRequest,
  formData: FormData
): Promise<{ ok: true } | { ok: false; response: NextResponse }> {
  const authToken = process.env.TWILIO_AUTH_TOKEN
  const signature = request.headers.get("x-twilio-signature")
  const isProduction = process.env.NODE_ENV === "production"

  if (isProduction && !authToken) {
    return { ok: false, response: NextResponse.json({ error: "Webhook misconfigured" }, { status: 500 }) }
  }

  if (authToken && signature) {
    const params: Record<string, string> = {}
    for (const [key, value] of formData.entries()) {
      params[key] = String(value)
    }

    if (!validateRequest(authToken, signature, request.url, params)) {
      return { ok: false, response: NextResponse.json({ error: "Invalid signature" }, { status: 401 }) }
    }
  } else if (isProduction) {
    return { ok: false, response: NextResponse.json({ error: "Missing signature" }, { status: 401 }) }
  }

  return { ok: true }
}

async function resolveInboundSmsClient(from: string, to: string) {
  const fromPhones = phoneCandidates(from)
  const toPhones = phoneCandidates(to)

  const previousMessage = await db.message.findFirst({
    where: {
      channel: "SMS",
      direction: "OUTBOUND",
      toAddress: { in: fromPhones },
      ...(toPhones.length > 0 ? { fromAddress: { in: toPhones } } : {}),
      clientId: { not: null },
    },
    orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      studioId: true,
      clientId: true,
      client: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          studioId: true,
        },
      },
    },
  })

  if (previousMessage?.client) {
    return {
      studioId: previousMessage.studioId,
      client: previousMessage.client,
      replyToId: previousMessage.id,
    }
  }

  const clients = await db.client.findMany({
    where: {
      phone: { in: fromPhones },
      isActive: true,
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      studioId: true,
    },
    take: 2,
  })

  if (clients.length !== 1) return null

  return {
    studioId: clients[0].studioId,
    client: clients[0],
    replyToId: null,
  }
}

// Replies to a studio's own Twilio number: the number's reply address is set to
// /api/webhooks/twilio/sms?studio=<id> when CURRENT connects it (src/lib/texts/account.ts).
async function handleStudioInboundSms(request: NextRequest, studioId: string, formData: FormData) {
  const form: Record<string, string> = {}
  for (const [key, value] of formData.entries()) form[key] = String(value)
  const verified = await verifyStudioTwilioRequest({
    studioId,
    signature: request.headers.get("x-twilio-signature"),
    requestUrl: request.url,
    kind: "inbound",
    form,
  })
  if (!verified) return NextResponse.json({ error: "Invalid signature" }, { status: 401 })

  const from = (form.From || "").trim()
  const to = (form.To || "").trim()
  const body = (form.Body || "").trim()
  const messageSid = (form.MessageSid || form.SmsSid || "").trim()
  if (!from || !body) return twiml()

  // STOP and START change marketing consent even when the number matches no single customer.
  await applyTextReplyKeyword({ studioId, from, body, messageSid: messageSid || null })

  const clients = await findStudioClientsByTextNumber(studioId, from)
  if (clients.length !== 1) {
    console.log("[Twilio SMS] Studio reply could not be matched to a single client", { studioId, from: maskTextNumber(from), matches: clients.length })
    return twiml()
  }
  const client = clients[0]
  const previous = await db.message.findFirst({
    where: { studioId, clientId: client.id, channel: "SMS", direction: "OUTBOUND" },
    orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
    select: { id: true },
  })
  const existing = messageSid
    ? await db.message.findFirst({ where: { externalId: messageSid, channel: "SMS", direction: "INBOUND" }, select: { id: true } })
    : null
  if (!existing) {
    await db.message.create({
      data: {
        channel: "SMS",
        direction: "INBOUND",
        status: "DELIVERED",
        body,
        fromAddress: from,
        toAddress: to || "unknown",
        fromName: `${client.firstName} ${client.lastName}`.trim(),
        threadId: `s_${studioId}_c_${client.id}`,
        replyToId: previous?.id || null,
        externalId: messageSid || null,
        sentAt: new Date(),
        deliveredAt: new Date(),
        studioId,
        clientId: client.id,
      },
    })
  }

  try {
    await cancelPendingAutomationJobsForReply({
      studioId,
      clientId: client.id,
      replyToJobId: null,
      reason: "Stopped because client replied by SMS",
    })
  } catch (error) {
    console.error("[Twilio SMS] Failed to cancel pending automation jobs after reply:", error)
  }
  return twiml()
}

export async function POST(request: NextRequest) {
  const formData = await request.formData()
  const studioId = request.nextUrl.searchParams.get("studio")?.trim() || ""
  if (studioId) {
    if (!/^[a-z0-9_]{10,64}$/i.test(studioId)) return NextResponse.json({ error: "Unknown studio" }, { status: 404 })
    return handleStudioInboundSms(request, studioId, formData)
  }
  const validation = await validateTwilioWebhook(request, formData)
  if (!validation.ok) return validation.response

  const from = String(formData.get("From") || "").trim()
  const to = String(formData.get("To") || "").trim()
  const body = String(formData.get("Body") || "").trim()
  const messageSid = String(formData.get("MessageSid") || formData.get("SmsSid") || "").trim()

  if (!from || !body) {
    return twiml()
  }

  const match = await resolveInboundSmsClient(from, to)
  if (!match) {
    console.log("[Twilio SMS] Inbound message could not be matched to a single client", { from, to })
    return twiml()
  }

  const existing = messageSid
    ? await db.message.findFirst({
        where: {
          externalId: messageSid,
          channel: "SMS",
          direction: "INBOUND",
        },
        select: { id: true },
      })
    : null

  if (!existing) {
    await db.message.create({
      data: {
        channel: "SMS",
        direction: "INBOUND",
        status: "DELIVERED",
        body,
        fromAddress: from,
        toAddress: to || process.env.TWILIO_PHONE_NUMBER || "unknown",
        fromName: `${match.client.firstName} ${match.client.lastName}`.trim(),
        threadId: `s_${match.studioId}_c_${match.client.id}`,
        replyToId: match.replyToId,
        externalId: messageSid || null,
        sentAt: new Date(),
        deliveredAt: new Date(),
        studioId: match.studioId,
        clientId: match.client.id,
      },
    })
  }

  if (isSmsOptOut(body)) {
    await db.client.update({
      where: { id: match.client.id },
      data: {
        marketingSmsOptIn: false,
        marketingConsentSource: "CLIENT_PROFILE",
        marketingConsentUpdatedAt: new Date(),
      },
    })
  }

  try {
    await cancelPendingAutomationJobsForReply({
      studioId: match.studioId,
      clientId: match.client.id,
      replyToJobId: match.replyToId,
      reason: "Stopped because client replied by SMS",
    })
  } catch (error) {
    console.error("[Twilio SMS] Failed to cancel pending automation jobs after reply:", error)
  }

  return twiml()
}

export async function GET() {
  return NextResponse.json({
    message: "Twilio SMS inbound webhook is active",
    webhookSecretConfigured: !!process.env.TWILIO_AUTH_TOKEN,
  })
}
