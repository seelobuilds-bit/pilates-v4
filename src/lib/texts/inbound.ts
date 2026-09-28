import { validateRequest } from "twilio"
import { db } from "@/lib/db"
import { textWebhookUrl } from "./account"
import { decryptStudioTextToken } from "./credentials"
import {
  TEXT_REPLY_CONSENT_SOURCE,
  mapTwilioMessageStatus,
  parseTextReplyKeyword,
  shouldApplyTextStatus,
  textReplyConsentChange,
} from "./logic"
import { nationalMobileDigits, normalizeTextNumber, studioUsesUkIrishNumbers } from "./phone-numbers"

// What Twilio tells us about a studio's texts: delivery reports and customers' replies.
// Every request is checked against that studio's own Auth Token before anything changes.

export async function verifyStudioTwilioRequest(params: {
  studioId: string
  signature: string | null
  requestUrl: string
  kind: "inbound" | "status"
  form: Record<string, string>
}) {
  if (!params.signature) return false
  const config = await db.studioSmsConfig.findUnique({
    where: { studioId: params.studioId },
    select: { accountSid: true, authToken: true },
  })
  const token = config?.accountSid ? decryptStudioTextToken(params.studioId, config.authToken) : null
  if (!config?.accountSid || !token) return false
  if (params.form.AccountSid && params.form.AccountSid !== config.accountSid) return false
  // Twilio signs the exact address it called: the one we registered, or what this server saw.
  const urls = [textWebhookUrl(params.kind, params.studioId), params.requestUrl].filter((url): url is string => Boolean(url))
  return urls.some((url) => validateRequest(token, params.signature!, url, params.form))
}

export async function applyTextStatusReport(
  studioId: string,
  report: { messageSid: string; status: string; errorCode?: string | null }
) {
  const next = mapTwilioMessageStatus(report.status)
  if (!report.messageSid || !next) return false
  const text = await db.studioTextMessage.findFirst({
    where: { studioId, providerSid: report.messageSid },
    select: { id: true, status: true, messageId: true, dedupeKey: true },
  })
  if (!text || !shouldApplyTextStatus(text.status, next)) return false
  const now = new Date()
  await db.studioTextMessage.update({
    where: { id: text.id },
    data: {
      status: next,
      ...(next === "DELIVERED" ? { deliveredAt: now } : {}),
      ...(report.errorCode ? { errorCode: report.errorCode } : {}),
    },
  })
  // Keep the customer's inbox conversation in step for staff and marketing texts. A campaign
  // text's inbox message belongs to its delivery row.
  const campaignDeliveryId = text.dedupeKey?.startsWith("campaign:") ? text.dedupeKey.slice("campaign:".length) : null
  const messageId =
    text.messageId ||
    (campaignDeliveryId
      ? (await db.campaignDelivery.findFirst({ where: { id: campaignDeliveryId, studioId }, select: { messageId: true } }))?.messageId
      : null)
  if (messageId && (next === "DELIVERED" || next === "FAILED" || next === "UNDELIVERED")) {
    await db.message
      .updateMany({
        where: { id: messageId, studioId, channel: "SMS" },
        data:
          next === "DELIVERED"
            ? { status: "DELIVERED", deliveredAt: now }
            : { status: "FAILED", failedReason: report.errorCode ? `Twilio error ${report.errorCode}` : "Not delivered" },
      })
      .catch(() => undefined)
  }
  return true
}

/** This studio's customers whose number is this mobile, however they typed it. */
export async function findStudioClientsByTextNumber(studioId: string, rawNumber: string) {
  const number = normalizeTextNumber(rawNumber)
  if (!number.ok) return []
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { country: true } })
  const nationalFormats = studioUsesUkIrishNumbers(studio?.country)
  const digits = nationalMobileDigits(number.e164)
  const candidates = await db.$queryRaw<
    { id: string; phone: string | null; firstName: string; lastName: string; marketingSmsOptIn: boolean; marketingConsentSource: string | null }[]
  >`
    SELECT "id", "phone", "firstName", "lastName", "marketingSmsOptIn", "marketingConsentSource"
    FROM "Client"
    WHERE "studioId" = ${studioId}
      AND "phone" IS NOT NULL
      AND regexp_replace("phone", '[^0-9]', '', 'g') LIKE ${`%${digits}`}
    LIMIT 50
  `
  return candidates.filter((client) => {
    const parsed = normalizeTextNumber(client.phone, { nationalFormats })
    return parsed.ok && parsed.e164 === number.e164
  })
}

/**
 * STOP (and UNSUBSCRIBE, CANCEL, END, QUIT, STOPALL) opts the customer out of marketing texts;
 * START only restores someone a STOP opted out, and never opts in someone who hadn't agreed.
 * Twilio itself also stops every text from that number until START.
 */
export async function applyTextReplyKeyword(params: { studioId: string; from: string; body: string; messageSid: string | null }) {
  const keyword = parseTextReplyKeyword(params.body)
  if (!keyword) return null
  const clients = await findStudioClientsByTextNumber(params.studioId, params.from)
  const now = new Date()
  const changing = clients.filter((client) => textReplyConsentChange(keyword, client) !== null)
  if (changing.length > 0) {
    await db.client.updateMany({
      // Re-checked in the update so a consent change made meanwhile is never overwritten.
      where: {
        id: { in: changing.map((client) => client.id) },
        studioId: params.studioId,
        ...(keyword === "STOP"
          ? { marketingSmsOptIn: true }
          : { marketingSmsOptIn: false, marketingConsentSource: TEXT_REPLY_CONSENT_SOURCE }),
      },
      data: {
        marketingSmsOptIn: keyword === "START",
        marketingConsentSource: TEXT_REPLY_CONSENT_SOURCE,
        marketingConsentUpdatedAt: now,
      },
    })
  }
  const number = normalizeTextNumber(params.from)
  await db.studioTextMessage.create({
    data: {
      studioId: params.studioId,
      kind: keyword === "STOP" ? "OPT_OUT" : "OPT_IN",
      direction: "INBOUND",
      status: "RECEIVED",
      toNumber: number.ok ? number.e164 : null,
      body: params.body.slice(0, 160),
      providerSid: params.messageSid || null,
      clientId: clients.length === 1 ? clients[0].id : null,
    },
  }).catch((error) => {
    // A repeat delivery of the same reply has the same MessageSid: already recorded.
    if (!(error instanceof Error && "code" in error && (error as { code?: string }).code === "P2002")) throw error
  })
  return { keyword, clientIds: changing.map((client) => client.id) }
}
