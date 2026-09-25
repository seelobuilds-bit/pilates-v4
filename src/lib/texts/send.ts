import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { PRISMA_TRANSACTION_OPTIONS } from "@/lib/db-runtime-config"
import { getStudioFeatureDefinition } from "@/lib/studio-features/registry"
import { getStudioFeatureValue, getStudioFeatures } from "@/lib/studio-features/store"
import { getAppBaseUrl } from "@/lib/studio-links"
import { getStudioOutboundCommunicationLock } from "@/lib/studio-outbound-communications"
import {
  TEXT_SCHEMA_PENDING_MESSAGE,
  isMissingTextSchema,
  loadStudioTextSendingAccount,
  textWebhookUrl,
} from "./account"
import {
  COUNTED_TEXT_STATUSES,
  TEXT_KIND_SWITCH,
  TEXT_SKIP_LABELS,
  buildTextOptOutCode,
  mapTwilioMessageStatus,
  previousTextOutcome,
  textMonthStart,
  type PreviousTextOutcome,
  type TextKind,
  type TextSkipReason,
} from "./logic"
import { normalizeTextNumber, studioUsesUkIrishNumbers } from "./phone-numbers"
import { getTextTransport } from "./transport"
import { appendTextFooter, marketingTextFooter, measureText, toPlainTextCharacters } from "./wording"

// Every text a studio sends goes through sendStudioText. It checks, in order: the studio's
// outbound lock, CURRENT's switches, the studio's own verified Twilio account, the customer's
// number, marketing consent, and the monthly limit. Studio-level "no" answers write nothing;
// customer-level ones are logged as skipped so they can be counted.

export type TextNotSentReason = "locked" | "texts_off" | "kind_off" | "not_connected" | "not_verified" | "schema_pending" | "empty_text" | "no_opt_out"

export const TEXT_NOT_SENT_MESSAGES: Record<TextNotSentReason, string> = {
  locked: "Texts from this studio are blocked while its outbound messages are locked.",
  texts_off: "Text messages are not switched on for this studio.",
  kind_off: "This kind of text is switched off for this studio.",
  not_connected: "This studio's Twilio account is not connected.",
  not_verified: "This studio's Twilio account has not passed its test text yet.",
  schema_pending: TEXT_SCHEMA_PENDING_MESSAGE,
  empty_text: "The text is empty.",
  no_opt_out: "Marketing texts need an opt-out line, and this server can't make one.",
}

type SendingAccount = Extract<Awaited<ReturnType<typeof loadStudioTextSendingAccount>>, { ready: true }>

export type StudioTextReadiness =
  | { ready: true; account: SendingAccount }
  | { ready: false; reason: TextNotSentReason; message: string }

function notReady(reason: TextNotSentReason): StudioTextReadiness {
  return { ready: false, reason, message: TEXT_NOT_SENT_MESSAGES[reason] }
}

/** Can this studio send this kind of text right now? Cheap enough to ask once per batch. */
export async function getStudioTextReadiness(studioId: string, kind: TextKind): Promise<StudioTextReadiness> {
  const lock = await getStudioOutboundCommunicationLock(studioId)
  if (lock.locked) return notReady("locked")

  if (kind !== "TEST") {
    const features = await getStudioFeatures(studioId)
    if (features["texts.enabled"] !== true) return notReady("texts_off")
    const kindSwitch = TEXT_KIND_SWITCH[kind]
    if (kindSwitch && features[kindSwitch] !== true) {
      const label = getStudioFeatureDefinition(kindSwitch)?.label || "These texts"
      return { ready: false, reason: "kind_off", message: `${label} are switched off for this studio.` }
    }
  }

  try {
    const account = await loadStudioTextSendingAccount(studioId, { allowUnverified: kind === "TEST" })
    if (!account.ready) return notReady(account.state === "needs_test" ? "not_verified" : "not_connected")
    return { ready: true, account }
  } catch (error) {
    if (isMissingTextSchema(error)) return notReady("schema_pending")
    throw error
  }
}

function textOptOutSecret() {
  return process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET || ""
}

/** The short opt-out link for marketing texts sent from a sender name. */
export function buildTextOptOutUrl(studioId: string, clientId: string) {
  const secret = textOptOutSecret()
  if (!secret) return null
  return `${getAppBaseUrl()}/t/${buildTextOptOutCode(secret, studioId, clientId)}`
}

/**
 * The last line of this studio's marketing texts, per customer. Campaigns and automations add it
 * when they write the text so previews match; sendStudioText adds it again if it is missing.
 */
export async function loadMarketingTextFooter(studioId: string, senderKind?: "number" | "name") {
  const kind =
    senderKind ??
    (await loadStudioTextSendingAccount(studioId, { allowUnverified: true })
      .then((account) => (account.ready ? account.senderKind : "number"))
      .catch(() => "number" as const))
  const wording = String(await getStudioFeatureValue(studioId, "texts.optOutWording"))
  return (clientId: string) => marketingTextFooter({ senderKind: kind, wording, optOutLink: kind === "name" ? buildTextOptOutUrl(studioId, clientId) : null })
}

export type SendStudioTextInput = {
  studioId: string
  kind: TextKind
  to: string | null | undefined
  body: string
  clientId?: string | null
  bookingId?: string | null
  classSessionId?: string | null
  /** One text per key per studio, ever: repeats come back as "duplicate". */
  dedupeKey?: string | null
  /** The inbox message this text belongs to, so delivery reports can update it. */
  messageId?: string | null
  /**
   * Other bookings this one text covers (a customer's multi-class checkout). They are claimed in
   * the same transaction as this text, so an overlapping sweep can never text them separately.
   */
  alsoReserve?: readonly { dedupeKey: string; bookingId?: string | null; classSessionId?: string | null }[]
  now?: Date
}

export type SendStudioTextResult =
  | { outcome: "sent"; textId: string; providerSid: string; logOnly: boolean; from: string; to: string; body: string; segments: number }
  | { outcome: "skipped"; reason: TextSkipReason; textId: string | null }
  | { outcome: "not_sent"; reason: TextNotSentReason; message: string }
  /** Already handled under the same key: `previous` says what really happened then. */
  | { outcome: "duplicate"; previous: PreviousTextOutcome; error: string | null }
  | { outcome: "failed"; textId: string; error: string; code: string | null }

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

type Reservation = NonNullable<SendStudioTextInput["alsoReserve"]>

async function reserveCoveredBookings(tx: Prisma.TransactionClient, base: Prisma.StudioTextMessageUncheckedCreateInput, covered: Reservation) {
  if (covered.length === 0) return
  // No skipDuplicates: if another run already claimed one of these, this whole claim is undone.
  await tx.studioTextMessage.createMany({
    data: covered.map((row) => ({
      studioId: base.studioId,
      kind: base.kind,
      direction: "OUTBOUND",
      status: "INCLUDED",
      clientId: base.clientId,
      bookingId: row.bookingId || null,
      classSessionId: row.classSessionId || null,
      dedupeKey: row.dedupeKey,
    })),
  })
}

/** A repeat of an earlier attempt: report what that attempt really did, never "sent" by default. */
async function duplicateOutcome(studioId: string, dedupeKey: string | null | undefined): Promise<SendStudioTextResult> {
  const previous = dedupeKey
    ? await db.studioTextMessage.findUnique({
        where: { studioId_dedupeKey: { studioId, dedupeKey } },
        select: { status: true, skipReason: true, errorMessage: true },
      })
    : null
  // No row under this key means the clash was on a booking another run is covering.
  if (!previous) return { outcome: "duplicate", previous: "skipped", error: "Covered by another text" }
  const outcome = previousTextOutcome(previous.status)
  const error =
    outcome === "failed"
      ? previous.errorMessage || "An earlier attempt at this text failed"
      : outcome === "skipped"
        ? (previous.skipReason && TEXT_SKIP_LABELS[previous.skipReason as TextSkipReason]) || "Not sent"
        : outcome === "in_doubt"
          ? "An earlier attempt at this text was interrupted and may have gone out, so it is not sent again"
          : null
  return { outcome: "duplicate", previous: outcome, error }
}

async function recordSkippedText(
  base: Prisma.StudioTextMessageUncheckedCreateInput,
  reason: TextSkipReason,
  covered: Reservation
): Promise<SendStudioTextResult> {
  try {
    const row = await db.$transaction(async (tx) => {
      const created = await tx.studioTextMessage.create({ data: { ...base, status: "SKIPPED", skipReason: reason }, select: { id: true } })
      await reserveCoveredBookings(tx, base, covered)
      return created
    }, PRISMA_TRANSACTION_OPTIONS)
    return { outcome: "skipped", reason, textId: row.id }
  } catch (error) {
    if (isUniqueViolation(error)) return duplicateOutcome(base.studioId, base.dedupeKey)
    if (isMissingTextSchema(error)) return { outcome: "not_sent", reason: "schema_pending", message: TEXT_SCHEMA_PENDING_MESSAGE }
    throw error
  }
}

export async function sendStudioText(
  input: SendStudioTextInput,
  options: { readiness?: StudioTextReadiness } = {}
): Promise<SendStudioTextResult> {
  const now = input.now ?? new Date()
  const readiness = options.readiness ?? (await getStudioTextReadiness(input.studioId, input.kind))
  if (!readiness.ready) return { outcome: "not_sent", reason: readiness.reason, message: readiness.message }
  const { account } = readiness

  const base: Prisma.StudioTextMessageUncheckedCreateInput = {
    studioId: input.studioId,
    kind: input.kind,
    direction: "OUTBOUND",
    status: "SENDING",
    fromSender: account.sender,
    clientId: input.clientId || null,
    bookingId: input.bookingId || null,
    classSessionId: input.classSessionId || null,
    dedupeKey: input.dedupeKey || null,
    messageId: input.messageId || null,
  }

  const covered = input.alsoReserve ?? []
  const number = normalizeTextNumber(input.to, { nationalFormats: studioUsesUkIrishNumbers(account.country) })
  if (!number.ok) return recordSkippedText(base, number.reason, covered)
  base.toNumber = number.e164

  let body = input.body
  if (input.kind === "MARKETING") {
    const client = input.clientId
      ? await db.client.findFirst({ where: { id: input.clientId, studioId: input.studioId }, select: { isActive: true, marketingSmsOptIn: true } })
      : null
    if (!client || client.isActive === false) return recordSkippedText(base, client ? "inactive_customer" : "no_consent", covered)
    if (!client.marketingSmsOptIn) return recordSkippedText(base, "no_consent", covered)
    const footer = (await loadMarketingTextFooter(input.studioId, account.senderKind))(input.clientId!)
    if (!footer) return { outcome: "not_sent", reason: "no_opt_out", message: TEXT_NOT_SENT_MESSAGES.no_opt_out }
    body = appendTextFooter(body, footer)
  }

  body = toPlainTextCharacters(body).trim()
  if (!body) return { outcome: "not_sent", reason: "empty_text", message: TEXT_NOT_SENT_MESSAGES.empty_text }
  const measured = measureText(body)
  base.body = body
  base.segments = measured.parts

  let reserved: { id: string; status: string }
  try {
    // One studio at a time: count this month's texts and claim a place under the limit.
    reserved = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`studio-texts:${input.studioId}`}))::text`
      const used =
        input.kind === "TEST"
          ? 0
          : await tx.studioTextMessage.count({
              where: {
                studioId: input.studioId,
                direction: "OUTBOUND",
                status: { in: [...COUNTED_TEXT_STATUSES] },
                createdAt: { gte: textMonthStart(now) },
              },
            })
      const limitReached = input.kind !== "TEST" && used >= account.monthlyLimit
      const created = await tx.studioTextMessage.create({
        data: { ...base, status: limitReached ? "SKIPPED" : "SENDING", skipReason: limitReached ? "limit_reached" : null },
        select: { id: true, status: true },
      })
      await reserveCoveredBookings(tx, base, covered)
      return created
    }, PRISMA_TRANSACTION_OPTIONS)
  } catch (error) {
    if (isUniqueViolation(error)) return duplicateOutcome(input.studioId, input.dedupeKey)
    if (isMissingTextSchema(error)) return { outcome: "not_sent", reason: "schema_pending", message: TEXT_SCHEMA_PENDING_MESSAGE }
    throw error
  }
  if (reserved.status === "SKIPPED") return { outcome: "skipped", reason: "limit_reached", textId: reserved.id }

  const transport = getTextTransport()
  const result = await transport.send(account.credentials, {
    from: account.sender,
    to: number.e164,
    body,
    statusCallback: textWebhookUrl("status", input.studioId),
  })

  if (!result.ok) {
    if (result.code === "21610") {
      await db.studioTextMessage.update({
        where: { id: reserved.id },
        data: { status: "SKIPPED", skipReason: "opted_out", errorCode: result.code, errorMessage: result.error },
      })
      return { outcome: "skipped", reason: "opted_out", textId: reserved.id }
    }
    await db.studioTextMessage.update({
      where: { id: reserved.id },
      data: { status: "FAILED", errorCode: result.code, errorMessage: result.error.slice(0, 500) },
    })
    return { outcome: "failed", textId: reserved.id, error: result.error, code: result.code }
  }

  const segments = result.segments ?? measured.parts
  await db.studioTextMessage.update({
    where: { id: reserved.id },
    data: { status: mapTwilioMessageStatus(result.status) ?? "QUEUED", providerSid: result.sid, segments, sentAt: now },
  })
  return { outcome: "sent", textId: reserved.id, providerSid: result.sid, logOnly: transport.mode === "log-only", from: account.sender, to: number.e164, body, segments }
}

/** How many more texts fit under the limit in the month of `at`; null for a later month. */
export async function remainingStudioTextsThisMonth(studioId: string, monthlyLimit: number, at: Date, now = new Date()) {
  if (textMonthStart(at).getTime() !== textMonthStart(now).getTime()) return null
  const used = await db.studioTextMessage.count({
    where: {
      studioId,
      direction: "OUTBOUND",
      status: { in: [...COUNTED_TEXT_STATUSES] },
      createdAt: { gte: textMonthStart(now) },
    },
  })
  return Math.max(0, monthlyLimit - used)
}

/** Link a sent text to the inbox message created for it afterwards. */
export async function linkTextToMessage(textId: string, messageId: string) {
  await db.studioTextMessage.update({ where: { id: textId }, data: { messageId } }).catch(() => undefined)
}
