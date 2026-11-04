import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { type EmailAttachment, sendEmail } from "@/lib/email"
import { loadStudioEmailBranding } from "@/lib/studio-email-branding"
import { getAppBaseUrl } from "@/lib/studio-links"
import { resolveStudioTimeZone } from "@/lib/timezone"
import { loadAccountantExport } from "@/lib/reporting/accountant-export-loader"
import {
  accountantReportForBusiness,
  buildAccountantExportCsv,
  formatAccountantMonth,
  shiftAccountantMonth,
} from "@/lib/reporting/accountant-export"
import { buildAccountantExportPrintHtml } from "@/lib/reporting/accountant-export-loader"
import { isAccountancyOn } from "./access"
import {
  ACCOUNTANT_PACK_MAX_BYTES,
  ACCOUNTANT_PACK_MAX_SCHEDULED_ATTEMPTS,
  accountantPackDueMonth,
  accountantPackFileName,
  attachmentBytes,
  buildAccountantPackEmail,
  packBusinessFigures,
  plainAccountantPackError,
  planReceiptAttachments,
  uniquePackFileNames,
} from "./accountant-pack"
import {
  ACCOUNTANT_MANUAL_SENDS_PER_HOUR,
  type AccountantSendHistoryItem,
  type AccountantSettingsValue,
  DEFAULT_ACCOUNTANT_SETTINGS,
} from "./accountant-settings"
import { type AccountancySummary, loadAccountancySummary } from "./month-summary"
import { buildPackCostsCsv, buildPackWagesCsv, loadPackWageRows } from "./pack-sources"
import { type ReceiptForPack, listReceiptsForMonth, readReceiptFile } from "./receipt-store"

// Puts the accountant's monthly pack together from the database and sends it. The rules (when it
// is due, file names, what fits, the email's words) are in accountant-pack.ts.

export type AccountantSendTrigger = "schedule" | "manual" | "test"

/** A send that started but never finished (the server stopped) is treated as failed after this. */
const STALE_SENDING_MS = 15 * 60 * 1000
/** Room for the email's own text next to the files. */
const EMAIL_BODY_ALLOWANCE_BYTES = 200 * 1024
/** Longest a send by hand spends fetching receipt files (the request may run for 300 s). */
const RECEIPT_READ_BUDGET_MS = 150 * 1000
/** The daily run stops starting new studios after this, so it ends well inside its 300 s. */
const SCHEDULE_START_BUDGET_MS = 150 * 1000
const BUSY_ERROR = "Another email to your accountant is being sent right now. Please wait a minute and try again."

export function isMissingAccountancyTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021" || error.code === "P2022") return true
  return error.code === "P2010" && (error.meta as { code?: string } | undefined)?.code === "42P01"
}

// ----------------------------------------------------------------------------- Settings

const settingsSelect = {
  accountantName: true,
  accountantEmails: true,
  sendDay: true,
  isEnabled: true,
  includeReceipts: true,
  copyOwner: true,
  lastSentMonth: true,
} as const

type StoredSettings = AccountantSettingsValue & { lastSentMonth: string | null }

export async function readAccountantSettings(studioId: string): Promise<StoredSettings> {
  const row = await db.accountantSettings.findUnique({ where: { studioId }, select: settingsSelect })
  return row ?? { ...DEFAULT_ACCOUNTANT_SETTINGS, lastSentMonth: null }
}

export async function saveAccountantSettings(studioId: string, value: AccountantSettingsValue) {
  const data = {
    accountantName: value.accountantName,
    accountantEmails: value.accountantEmails,
    sendDay: value.sendDay,
    isEnabled: value.isEnabled,
    includeReceipts: value.includeReceipts,
    copyOwner: value.copyOwner,
  }
  return db.accountantSettings.upsert({ where: { studioId }, create: { studioId, ...data }, update: data, select: settingsSelect })
}

export async function loadAccountantSendHistory(studioId: string, take = 12): Promise<AccountantSendHistoryItem[]> {
  await settleStaleSends(studioId)
  const rows = await db.accountantMonthlySend.findMany({
    where: { studioId },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, month: true, status: true, trigger: true, recipients: true, error: true, sentAt: true, createdAt: true },
  })
  return rows.map((row) => ({
    id: row.id,
    month: row.month,
    monthLabel: formatAccountantMonth(row.month),
    status: row.status,
    trigger: row.trigger,
    recipients: row.recipients,
    error: row.error,
    at: (row.sentAt ?? row.createdAt).toISOString(),
  }))
}

/** Manual sends ("test" and "now") in the last hour; more than the limit are refused. */
export async function manualSendsInLastHour(studioId: string, now = new Date()) {
  return db.accountantMonthlySend.count({
    where: { studioId, trigger: { in: ["manual", "test"] }, createdAt: { gte: new Date(now.getTime() - 60 * 60 * 1000) } },
  })
}

export function isManualSendLimitReached(count: number) {
  return count >= ACCOUNTANT_MANUAL_SENDS_PER_HOUR
}

// ----------------------------------------------------------------------------- Studio

export async function loadPackStudio(studioId: string) {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: { name: true, timezone: true, country: true, owner: { select: { email: true } } },
  })
  if (!studio) return null
  return {
    studioName: studio.name,
    timeZone: resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country }),
    ownerEmail: studio.owner?.email?.trim().toLowerCase() || null,
  }
}

/** Accountant addresses, plus the owner when "Send a copy to me" is on (once, never twice). */
export function packRecipients(settings: Pick<AccountantSettingsValue, "accountantEmails" | "copyOwner">, ownerEmail: string | null) {
  const to = [...settings.accountantEmails]
  if (settings.copyOwner && ownerEmail && !to.includes(ownerEmail)) to.push(ownerEmail)
  return to
}

// ----------------------------------------------------------------------------- The pack

async function readSummary(studioId: string, month: string): Promise<AccountancySummary> {
  try {
    return await loadAccountancySummary(studioId, { fromMonth: month, toMonth: month })
  } catch (error) {
    console.error("[ACCOUNTANT PACK] Profit figures could not be read; sending sales only", { studioId, month, error })
    return { businesses: [], months: [], rows: [] }
  }
}

async function readReceipts(studioId: string, month: string): Promise<ReceiptForPack[]> {
  try {
    return await listReceiptsForMonth(studioId, month)
  } catch (error) {
    console.error("[ACCOUNTANT PACK] Receipts could not be listed", { studioId, month, error })
    return []
  }
}

export async function assembleAccountantPack(input: {
  studioId: string
  month: string
  settings: Pick<AccountantSettingsValue, "accountantName" | "includeReceipts">
  isTest: boolean
  now?: Date
  /** Stop fetching receipt files at this time (ms since 1970); the rest are listed instead. */
  receiptDeadline?: number
}) {
  const now = input.now ?? new Date()
  const receiptDeadline = input.receiptDeadline ?? Date.now() + RECEIPT_READ_BUDGET_MS
  const loaded = await loadAccountantExport(input.studioId, input.month, now)
  if (!loaded) throw new Error("Studio not found")
  if (loaded.report.month !== input.month) throw new Error(`Month ${input.month} is not finished yet`)
  const { studioName, businesses, report } = loaded
  const [summary, branding, wageRows] = await Promise.all([
    readSummary(input.studioId, input.month),
    loadStudioEmailBranding(input.studioId),
    loadPackWageRows(input.studioId, input.month).catch((error) => {
      console.error("[ACCOUNTANT PACK] Wages could not be read", { studioId: input.studioId, month: input.month, error })
      return []
    }),
  ])

  // Statements and spreadsheets first: they always go, whatever the receipts. Every file is for
  // one business (one currency), so euro and sterling never share a file.
  const files: Array<EmailAttachment & { filename: string }> = []
  for (const business of businesses) {
    const own = accountantReportForBusiness(report, business)
    files.push({
      filename: accountantPackFileName(input.month, business.name, "sales"),
      content: buildAccountantExportCsv(own, `${business.name} (${studioName})`),
      contentType: "text/csv; charset=utf-8",
    })
    files.push({
      filename: accountantPackFileName(input.month, business.name, "statement"),
      content: buildAccountantExportPrintHtml({ studioName, report: own, generatedAt: now, business }),
      contentType: "text/html; charset=utf-8",
    })
    const costsCsv = await buildPackCostsCsv({ studioId: input.studioId, month: input.month, business, summary }).catch((error) => {
      console.error("[ACCOUNTANT PACK] Costs spreadsheet failed", { studioId: input.studioId, business: business.key, error })
      return null
    })
    if (costsCsv) {
      files.push({ filename: accountantPackFileName(input.month, business.name, "costs"), content: costsCsv, contentType: "text/csv; charset=utf-8" })
    }
    const wagesCsv = buildPackWagesCsv({ month: input.month, business, wageRows })
    if (wagesCsv) {
      files.push({ filename: accountantPackFileName(input.month, business.name, "wages"), content: wagesCsv, contentType: "text/csv; charset=utf-8" })
    }
  }

  // Receipts, oldest first, while they fit.
  const receiptFiles: Array<EmailAttachment & { receipt: ReceiptForPack }> = []
  const receiptsTooBig: ReceiptForPack[] = []
  const receiptsUnreadable: ReceiptForPack[] = []
  if (input.settings.includeReceipts) {
    const receipts = await readReceipts(input.studioId, input.month)
    const fixedBytes = files.reduce((total, file) => total + attachmentBytes(file.content), 0)
    let budget = ACCOUNTANT_PACK_MAX_BYTES - fixedBytes - EMAIL_BODY_ALLOWANCE_BYTES
    const plan = planReceiptAttachments(receipts, budget)
    receiptsTooBig.push(...plan.tooBig)
    for (const receipt of plan.attach) {
      // Slow storage must not stop the email: once the time is up the rest are listed instead.
      if (Date.now() > receiptDeadline) {
        receiptsUnreadable.push(receipt)
        continue
      }
      let content: Buffer
      try {
        content = await readReceiptFile(receipt)
      } catch (error) {
        console.error("[ACCOUNTANT PACK] Receipt file could not be read", { studioId: input.studioId, receiptId: receipt.id, error })
        receiptsUnreadable.push(receipt)
        continue
      }
      // The stored size can be out of date; the real bytes decide.
      if (content.length > budget) {
        receiptsTooBig.push(receipt)
        continue
      }
      budget -= content.length
      receiptFiles.push({ filename: receipt.fileName, content, contentType: receipt.mimeType || undefined, receipt })
    }
  }

  const names = uniquePackFileNames([...files.map((file) => file.filename), ...receiptFiles.map((file) => file.filename)])
  const attachments: EmailAttachment[] = [...files, ...receiptFiles].map((file, index) => ({
    filename: names[index],
    content: file.content,
    ...(file.contentType ? { contentType: file.contentType } : {}),
  }))

  const attachedByCurrency = new Map<string, number>()
  let receiptsWithoutBusiness = 0
  for (const { receipt } of receiptFiles) {
    const currency = receipt.currency?.toLowerCase() ?? null
    if (businesses.length === 1) attachedByCurrency.set(businesses[0].currency, (attachedByCurrency.get(businesses[0].currency) ?? 0) + 1)
    else if (currency && businesses.some((business) => business.currency === currency)) attachedByCurrency.set(currency, (attachedByCurrency.get(currency) ?? 0) + 1)
    else receiptsWithoutBusiness += 1
  }

  const email = buildAccountantPackEmail({
    studioName,
    month: input.month,
    accountantName: input.settings.accountantName,
    branding,
    businesses: businesses.map((business) =>
      packBusinessFigures({
        business,
        month: input.month,
        salesTotals: report.currencies.find((totals) => totals.currency === business.currency) ?? null,
        summaryRow: summary.rows.find((row) => row.month === input.month && row.currency === business.currency) ?? null,
        receiptsAttached: attachedByCurrency.get(business.currency) ?? 0,
      })
    ),
    attachmentNames: attachments.map((attachment) => attachment.filename),
    receiptsTooBig: receiptsTooBig.map((receipt) => receipt.fileName),
    receiptsUnreadable: receiptsUnreadable.map((receipt) => receipt.fileName),
    receiptsWithoutBusiness,
    receiptsAttached: receiptFiles.length,
    receiptsUrl: `${getAppBaseUrl()}/studio/reports/accountancy#receipts`,
    includeReceipts: input.settings.includeReceipts,
    isTest: input.isTest,
  })
  return { ...email, attachments, studioName }
}

// ----------------------------------------------------------------------------- Sending

/** Sends that started over 15 minutes ago and never finished (the server stopped) become failed. */
async function settleStaleSends(studioId: string, now = new Date()) {
  const stale = await db.accountantMonthlySend.findMany({
    where: { studioId, status: "SENDING", createdAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) } },
    select: { id: true, month: true, trigger: true },
  })
  for (const row of stale) {
    await db.accountantMonthlySend.updateMany({
      where: { id: row.id, status: "SENDING" },
      data: { status: "FAILED", error: "It stopped before it finished. Please try again." },
    })
    if (row.trigger === "schedule") {
      // Let tomorrow's run try this month again.
      await db.accountantSettings.updateMany({
        where: { studioId, lastSentMonth: row.month },
        data: { lastSentMonth: shiftAccountantMonth(row.month, -1) },
      })
    }
  }
}

async function isOlderSendGoing(studioId: string, record: { id: string; createdAt: Date }) {
  const others = await db.accountantMonthlySend.findMany({
    where: {
      studioId,
      status: "SENDING",
      id: { not: record.id },
      createdAt: { gte: new Date(Date.now() - STALE_SENDING_MS) },
    },
    select: { id: true, createdAt: true },
  })
  return others.some(
    (other) =>
      other.createdAt.getTime() < record.createdAt.getTime() ||
      (other.createdAt.getTime() === record.createdAt.getTime() && other.id < record.id)
  )
}

/** Whether a pack is being sent for the studio right now (for the buttons). */
export async function isAccountantSendGoing(studioId: string) {
  const count = await db.accountantMonthlySend.count({
    where: { studioId, status: "SENDING", createdAt: { gte: new Date(Date.now() - STALE_SENDING_MS) } },
  })
  return count > 0
}

export type AccountantPackSendResult = { ok: true; sendId: string } | { ok: false; sendId: string | null; error: string }

/**
 * Builds and sends one pack, recording it in the send history as it goes. Does not decide whether
 * the pack is due; the schedule and the buttons do that.
 */
export async function sendAccountantPack(input: {
  studioId: string
  month: string
  trigger: AccountantSendTrigger
  to: string[]
  replyTo: string | null
  settings: Pick<AccountantSettingsValue, "accountantName" | "includeReceipts">
  now?: Date
  receiptDeadline?: number
}): Promise<AccountantPackSendResult> {
  if (input.to.length === 0) return { ok: false, sendId: null, error: "There is no email address to send to." }
  const record = await db.accountantMonthlySend.create({
    data: { studioId: input.studioId, month: input.month, status: "SENDING", trigger: input.trigger, recipients: input.to },
    select: { id: true, createdAt: true },
  })
  // One pack at a time per studio: a double click, or a send by hand while the daily run is
  // sending, must not email the accountant twice. Both write their row first, then the newer
  // one steps back.
  if (await isOlderSendGoing(input.studioId, record)) {
    await db.accountantMonthlySend.delete({ where: { id: record.id } }).catch(() => undefined)
    return { ok: false, sendId: null, error: BUSY_ERROR }
  }
  try {
    const pack = await assembleAccountantPack({
      studioId: input.studioId,
      month: input.month,
      settings: input.settings,
      isTest: input.trigger === "test",
      now: input.now,
      receiptDeadline: input.receiptDeadline,
    })
    const result = await sendEmail({
      studioId: input.studioId,
      to: input.to,
      subject: pack.subject,
      html: pack.html,
      text: pack.text,
      replyTo: input.replyTo ?? undefined,
      attachments: pack.attachments,
      // One key per attempt: the provider never delivers the same attempt twice, and a later
      // retry (perhaps to a corrected address) is not mistaken for this one.
      idempotencyKey: `accountant-pack-${record.id}`,
    })
    if (!result.success) {
      console.error("[ACCOUNTANT PACK] Email provider refused the pack", { studioId: input.studioId, month: input.month, error: result.error })
      const error = plainAccountantPackError(result.error)
      await db.accountantMonthlySend.update({ where: { id: record.id }, data: { status: "FAILED", error } })
      return { ok: false, sendId: record.id, error }
    }
    await db.accountantMonthlySend.update({
      where: { id: record.id },
      data: { status: "SENT", emailId: result.messageId ?? null, sentAt: new Date(), error: null },
    })
    return { ok: true, sendId: record.id }
  } catch (error) {
    console.error("[ACCOUNTANT PACK] Pack could not be built or sent", { studioId: input.studioId, month: input.month, error })
    const plain = plainAccountantPackError(error)
    await db.accountantMonthlySend
      .update({ where: { id: record.id }, data: { status: "FAILED", error: plain } })
      .catch((recordError) => console.error("[ACCOUNTANT PACK] Could not record the failure", recordError))
    return { ok: false, sendId: record.id, error: plain }
  }
}

/** After a pack goes by hand, the schedule should not send the same month again. */
export async function markAccountantMonthSent(studioId: string, month: string) {
  await db.accountantSettings.updateMany({
    where: { studioId, OR: [{ lastSentMonth: null }, { lastSentMonth: { lt: month } }] },
    data: { lastSentMonth: month },
  })
}

// ----------------------------------------------------------------------------- The daily run

type ScheduleOutcome = { studioId: string; result: "sent" | "failed" | "not_due" | "skipped"; month?: string; note?: string }

let warnedMissingTables = false

async function runOneStudio(
  settings: StoredSettings & { studioId: string },
  now: Date,
  receiptDeadline: number
): Promise<ScheduleOutcome> {
  const { studioId } = settings
  if (settings.accountantEmails.length === 0) return { studioId, result: "skipped", note: "no accountant email" }
  if (!(await isAccountancyOn(studioId))) return { studioId, result: "skipped", note: "accountancy switch off" }
  const studio = await loadPackStudio(studioId)
  if (!studio) return { studioId, result: "skipped", note: "studio not found" }

  await settleStaleSends(studioId, now)
  const fresh = await readAccountantSettings(studioId)
  const month = accountantPackDueMonth({ now, timeZone: studio.timeZone, sendDay: fresh.sendDay, lastSentMonth: fresh.lastSentMonth })
  if (!month) return { studioId, result: "not_due" }

  const failures = await db.accountantMonthlySend.count({ where: { studioId, month, trigger: "schedule", status: "FAILED" } })
  if (failures >= ACCOUNTANT_PACK_MAX_SCHEDULED_ATTEMPTS) return { studioId, result: "skipped", month, note: "gave up after repeated failures" }

  // Claim the month before sending, so two runs at once can never both send it.
  const claimed = await db.accountantSettings.updateMany({
    where: { studioId, isEnabled: true, OR: [{ lastSentMonth: null }, { lastSentMonth: { lt: month } }] },
    data: { lastSentMonth: month },
  })
  if (claimed.count === 0) return { studioId, result: "skipped", month, note: "already claimed" }

  const result = await sendAccountantPack({
    studioId,
    month,
    trigger: "schedule",
    to: packRecipients(fresh, studio.ownerEmail),
    replyTo: studio.ownerEmail,
    settings: fresh,
    now,
    receiptDeadline,
  }).catch((error): AccountantPackSendResult => {
    console.error("[ACCOUNTANT PACK] Scheduled send crashed", { studioId, month, error })
    return { ok: false, sendId: null, error: plainAccountantPackError(error) }
  })
  if (result.ok) return { studioId, result: "sent", month }

  // Give the month back so tomorrow's run tries again.
  await db.accountantSettings.updateMany({ where: { studioId, lastSentMonth: month }, data: { lastSentMonth: fresh.lastSentMonth } })
  return { studioId, result: "failed", month, note: result.error }
}

/** Every studio with the monthly email on: send last month's pack if today is the day (or after). */
export async function runAccountantPackSchedule(now = new Date()) {
  let candidates: Array<StoredSettings & { studioId: string }>
  try {
    candidates = await db.accountantSettings.findMany({
      where: { isEnabled: true },
      select: { studioId: true, ...settingsSelect },
    })
  } catch (error) {
    if (!isMissingAccountancyTable(error)) throw error
    if (!warnedMissingTables) {
      warnedMissingTables = true
      console.warn("[ACCOUNTANT PACK] Accountancy tables are missing; nothing sent. Apply prisma/sql/add_accountancy.sql.")
    }
    return { ok: true, note: "Accountancy tables are not set up yet, so nothing was sent.", checked: 0, sent: 0, failed: 0, outcomes: [] }
  }

  const outcomes: ScheduleOutcome[] = []
  const startedAt = Date.now()
  for (const settings of candidates) {
    const elapsed = Date.now() - startedAt
    if (elapsed > SCHEDULE_START_BUDGET_MS) {
      // Out of time: these studios are still due, so tomorrow's run sends them.
      outcomes.push({ studioId: settings.studioId, result: "skipped", note: "out of time; tomorrow's run sends it" })
      continue
    }
    try {
      const receiptDeadline = startedAt + SCHEDULE_START_BUDGET_MS + 60 * 1000
      outcomes.push(await runOneStudio(settings, now, receiptDeadline))
    } catch (error) {
      // One studio failing never stops the others.
      console.error("[ACCOUNTANT PACK] Studio run failed", { studioId: settings.studioId, error })
      outcomes.push({ studioId: settings.studioId, result: "failed", note: plainAccountantPackError(error) })
    }
  }
  return {
    ok: true,
    checked: candidates.length,
    sent: outcomes.filter((outcome) => outcome.result === "sent").length,
    failed: outcomes.filter((outcome) => outcome.result === "failed").length,
    outcomes,
  }
}
