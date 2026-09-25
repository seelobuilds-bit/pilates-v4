import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getAppBaseUrl } from "@/lib/studio-links"
import { decryptStudioTextToken, encryptStudioTextToken, isTextCredentialEnvelope, textCredentialStorageReady } from "./credentials"
import { maskTextNumber, normalizeTextNumber, parseTextSender } from "./phone-numbers"
import { TWILIO_ACCOUNT_SID_PATTERN, getTextTransport, type TwilioCredentials } from "./transport"

// A studio's own Twilio account: connecting it, testing it and reading it back for sending.

export const DEFAULT_MONTHLY_TEXT_LIMIT = 1000
export const MAX_MONTHLY_TEXT_LIMIT = 100000

export class TextAccountInputError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

/** True when the database update for texts (prisma/sql/add_studio_text_messages.sql) is missing. */
export function isMissingTextSchema(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021" || error.code === "P2022") return true
  return error.code === "P2010" && ["42P01", "42703"].includes(String(error.meta?.code))
}

export const TEXT_SCHEMA_PENDING_MESSAGE =
  "The database update for text messages has not been applied yet. Apply prisma/sql/add_studio_text_messages.sql first."

const accountSelect = {
  accountSid: true,
  authToken: true,
  fromNumber: true,
  isVerified: true,
  verifiedAt: true,
  monthlyLimit: true,
  accountLabel: true,
  accountType: true,
  connectedAt: true,
  lastTestAt: true,
  lastTestTo: true,
  lastTestStatus: true,
  lastTestError: true,
  lastTestSid: true,
  studio: { select: { country: true } },
} satisfies Prisma.StudioSmsConfigSelect

type AccountRow = Prisma.StudioSmsConfigGetPayload<{ select: typeof accountSelect }>

export type StudioTextAccountState = "not_connected" | "token_unreadable" | "needs_test" | "verified"

function describeAccount(studioId: string, row: AccountRow | null) {
  const sender = parseTextSender(row?.fromNumber)
  const hasCredentials = Boolean(row?.accountSid && row?.authToken)
  const token = hasCredentials ? decryptStudioTextToken(studioId, row?.authToken) : null
  let state: StudioTextAccountState = "not_connected"
  if (hasCredentials && sender.ok) {
    if (!token) state = "token_unreadable"
    else state = row?.isVerified ? "verified" : "needs_test"
  }
  return { row, sender, token, state }
}

async function readAccountRow(studioId: string) {
  return db.studioSmsConfig.findUnique({ where: { studioId }, select: accountSelect })
}

/** Everything the send path needs, or null when this studio cannot text yet. */
export async function loadStudioTextSendingAccount(studioId: string, options: { allowUnverified?: boolean } = {}) {
  const { row, sender, token, state } = describeAccount(studioId, await readAccountRow(studioId))
  if (!row || !token || !sender.ok || !row.accountSid) return { ready: false as const, state }
  if (state !== "verified" && !options.allowUnverified) return { ready: false as const, state }
  return {
    ready: true as const,
    state,
    credentials: { accountSid: row.accountSid, authToken: token } satisfies TwilioCredentials,
    sender: sender.value,
    senderKind: sender.kind,
    monthlyLimit: row.monthlyLimit,
    verifiedAt: row.verifiedAt,
    country: row.studio.country,
  }
}

/** What CURRENT admin sees on the Communications tab. Never includes the token. */
export async function loadStudioTextAccountForAdmin(studioId: string) {
  const { row, sender, state } = describeAccount(studioId, await readAccountRow(studioId))
  return {
    state,
    accountSid: row?.accountSid || null,
    hasToken: Boolean(row?.authToken),
    tokenStoredSafely: row?.authToken ? isTextCredentialEnvelope(row.authToken) : null,
    sender: row?.fromNumber || null,
    senderKind: sender.ok ? sender.kind : null,
    monthlyLimit: row?.monthlyLimit ?? DEFAULT_MONTHLY_TEXT_LIMIT,
    verifiedAt: state === "verified" && row?.verifiedAt ? row.verifiedAt.toISOString() : null,
    accountLabel: row?.accountLabel || null,
    accountType: row?.accountType || null,
    connectedAt: row?.connectedAt?.toISOString() || null,
    lastTest: row?.lastTestAt
      ? {
          at: row.lastTestAt.toISOString(),
          to: row.lastTestTo,
          status: row.lastTestStatus,
          error: row.lastTestError,
        }
      : null,
  }
}

/** Where Twilio should send replies and delivery reports for this studio, or null on a local copy. */
export function textWebhookUrl(kind: "inbound" | "status", studioId: string) {
  const base = getAppBaseUrl()
  let url: URL
  try {
    url = new URL(base)
  } catch {
    return null
  }
  if (url.protocol !== "https:" || ["localhost", "127.0.0.1"].includes(url.hostname)) return null
  const path = kind === "inbound" ? "/api/webhooks/twilio/sms" : "/api/webhooks/twilio/sms-status"
  return `${url.origin}${path}?studio=${encodeURIComponent(studioId)}`
}

/**
 * Connect (or update) a studio's Twilio account. The details are checked with Twilio first;
 * changing the account, token or sender means a new test text is needed before texts go out.
 */
export async function connectStudioTextAccount(params: {
  studioId: string
  accountSid: string
  authToken?: string | null
  sender: string
  monthlyLimit?: number | null
}) {
  const accountSid = params.accountSid.trim()
  if (!TWILIO_ACCOUNT_SID_PATTERN.test(accountSid)) {
    throw new TextAccountInputError("The Account SID starts with AC and is 34 characters long. Copy it from the Twilio console.")
  }
  const sender = parseTextSender(params.sender)
  if (!sender.ok) throw new TextAccountInputError(sender.error)
  const monthlyLimit = params.monthlyLimit ?? DEFAULT_MONTHLY_TEXT_LIMIT
  if (!Number.isInteger(monthlyLimit) || monthlyLimit < 1 || monthlyLimit > MAX_MONTHLY_TEXT_LIMIT) {
    throw new TextAccountInputError(`The monthly limit must be a whole number from 1 to ${MAX_MONTHLY_TEXT_LIMIT.toLocaleString("en-GB")}.`)
  }
  if (!textCredentialStorageReady()) {
    throw new TextAccountInputError("Secure storage for texting passwords is not set up on this server, so the account can't be saved.", 503)
  }

  const existing = await readAccountRow(params.studioId)
  const newToken = params.authToken?.trim() || ""
  const token = newToken || (existing?.accountSid === accountSid ? decryptStudioTextToken(params.studioId, existing?.authToken) : null)
  if (!token) throw new TextAccountInputError("Enter the Auth Token from the Twilio console.")

  const transport = getTextTransport()
  const credentials = { accountSid, authToken: token }
  const account = await transport.checkAccount(credentials)
  if (!account.ok) throw new TextAccountInputError(account.error)
  if (account.status !== "active") {
    throw new TextAccountInputError(`This Twilio account is ${account.status}, so it can't send texts.`)
  }

  const warnings: string[] = []
  if (sender.kind === "number") {
    const number = await transport.findNumber(credentials, sender.value)
    if (!number.ok) throw new TextAccountInputError(number.error)
    const inboundUrl = textWebhookUrl("inbound", params.studioId)
    if (inboundUrl && number.smsUrl !== inboundUrl) {
      const updated = await transport.setInboundUrl(credentials, number.sid, inboundUrl)
      if (!updated.ok) warnings.push(`Replies may not reach the inbox: ${updated.error}`)
    }
  }

  const detailsChanged =
    !existing ||
    existing.accountSid !== accountSid ||
    existing.fromNumber !== sender.value ||
    Boolean(newToken)
  const keptEnvelope = !newToken && existing?.accountSid === accountSid ? existing.authToken : null
  const data = {
    provider: "twilio",
    accountSid,
    authToken: keptEnvelope || encryptStudioTextToken(params.studioId, token),
    fromNumber: sender.value,
    monthlyLimit,
    accountLabel: account.label.slice(0, 120),
    accountType: account.type,
    ...(detailsChanged ? { isVerified: false, verifiedAt: null, connectedAt: new Date() } : {}),
  }
  await db.studioSmsConfig.upsert({
    where: { studioId: params.studioId },
    create: { studioId: params.studioId, ...data, connectedAt: new Date() },
    update: data,
    select: { id: true },
  })
  return { warnings, needsTest: detailsChanged || !existing?.isVerified }
}

/** Only the monthly limit, without touching the account. */
export async function updateStudioTextLimit(studioId: string, monthlyLimit: number) {
  if (!Number.isInteger(monthlyLimit) || monthlyLimit < 1 || monthlyLimit > MAX_MONTHLY_TEXT_LIMIT) {
    throw new TextAccountInputError(`The monthly limit must be a whole number from 1 to ${MAX_MONTHLY_TEXT_LIMIT.toLocaleString("en-GB")}.`)
  }
  const updated = await db.studioSmsConfig.updateMany({ where: { studioId }, data: { monthlyLimit } })
  if (updated.count === 0) throw new TextAccountInputError("Connect the Twilio account first.", 409)
}

export async function disconnectStudioTextAccount(studioId: string) {
  await db.studioSmsConfig.updateMany({
    where: { studioId },
    data: { accountSid: null, authToken: null, isVerified: false, verifiedAt: null, accountLabel: null, accountType: null, connectedAt: null },
  })
}

export function validateTestTextNumber(raw: string | null | undefined) {
  const number = normalizeTextNumber(raw)
  if (!number.ok) throw new TextAccountInputError("Type a UK or Irish mobile number to send the test text to.")
  return number.e164
}

export async function recordTestTextResult(
  studioId: string,
  result: { to: string; ok: boolean; verifies: boolean; sid?: string | null; status?: string | null; error?: string | null }
) {
  const now = new Date()
  await db.studioSmsConfig.update({
    where: { studioId },
    data: {
      lastTestAt: now,
      lastTestTo: maskTextNumber(result.to),
      lastTestStatus: result.ok ? result.status || "sent" : "failed",
      lastTestError: result.ok ? null : result.error || "Twilio did not send the text",
      lastTestSid: result.sid || null,
    },
    select: { id: true },
  })
  // Verified from the first real test Twilio accepted (never from a log-only copy of the app);
  // a later test must not move that time, because nothing booked before it is ever texted.
  if (result.ok && result.verifies) {
    await db.studioSmsConfig.updateMany({ where: { studioId, isVerified: false }, data: { isVerified: true, verifiedAt: now } })
  }
}
