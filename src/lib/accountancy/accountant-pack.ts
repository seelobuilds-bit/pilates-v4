import {
  type EmailBranding,
  emailButton,
  emailDetails,
  emailHeading,
  emailHtmlToText,
  emailMuted,
  emailNotice,
  emailParagraph,
  renderEmailShell,
  resolveEmailTheme,
} from "../email-layout"
import { accountantMonthOf, type AccountantExportCurrencyTotals, formatAccountantMonth, shiftAccountantMonth } from "../reporting/accountant-export"
import { getDatePartsInTimeZone } from "../timezone"
import type { AccountingBusiness } from "./businesses"
import type { AccountancyBusinessMonth } from "./month-summary"
import { formatMoneyMinor } from "./money"

// The accountant's monthly pack: on the studio's chosen day, last month's figures, statements,
// spreadsheets and receipts go to the accountant in one email. Everything here is pure (no
// database, no email) so scripts/tests/accountancy-accountant-pack-logic.ts can check it; the
// sending lives in accountant-pack-send.ts.

/**
 * The email provider takes 40 MB once files are encoded (which adds a third), so about 30 MB of
 * real files. 28 MB leaves room for the email itself.
 */
export const ACCOUNTANT_PACK_MAX_BYTES = 28 * 1024 * 1024

/** Scheduled sends for one month stop after this many failures; the owner can still send by hand. */
export const ACCOUNTANT_PACK_MAX_SCHEDULED_ATTEMPTS = 3

// ----------------------------------------------------------------------------- When it is due

/** Today's date (YYYY-MM-DD) where the studio is. */
export function studioToday(now: Date, timeZone: string) {
  return getDatePartsInTimeZone(now, timeZone).date
}

/**
 * Which month's pack the daily run should send today, or null. On or after the studio's send day,
 * last month's pack is due unless it has gone already. Months are YYYY-MM so they compare as text.
 */
export function accountantPackDueMonth(input: { now: Date; timeZone: string; sendDay: number; lastSentMonth: string | null }) {
  const today = studioToday(input.now, input.timeZone)
  const day = Number(today.slice(8, 10))
  if (day < input.sendDay) return null
  const month = shiftAccountantMonth(today.slice(0, 7), -1)
  if (input.lastSentMonth && input.lastSentMonth >= month) return null
  return month
}

/** The month a "send now" covers: the last month that has fully ended where the studio is. */
export function accountantPackLastMonth(now: Date, timeZone: string) {
  return shiftAccountantMonth(accountantMonthOf(now, timeZone), -1)
}

/** How far back "Send now" and "Send me a test" can go. */
export const ACCOUNTANT_PACK_MONTH_CHOICES = 12

/** The finished months an owner can send by hand, newest first (last month first). */
export function accountantPackMonthChoices(now: Date, timeZone: string, count = ACCOUNTANT_PACK_MONTH_CHOICES) {
  const months: string[] = []
  for (let month = accountantPackLastMonth(now, timeZone); months.length < count; month = shiftAccountantMonth(month, -1)) {
    months.push(month)
  }
  return months
}

/** A month the owner may send by hand: already finished where the studio is, and not too long ago. */
export function isSendableAccountantMonth(value: unknown, now: Date, timeZone: string): value is string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return false
  return accountantPackMonthChoices(now, timeZone).includes(value)
}

/** The daily run starts at 07:00 UTC (vercel.json). */
export const ACCOUNTANT_PACK_RUN_HOUR_UTC = 7

function nextRunWords(now: Date) {
  return now.getUTCHours() < ACCOUNTANT_PACK_RUN_HOUR_UTC ? "this morning" : "tomorrow morning"
}

function monthName(month: string) {
  return formatAccountantMonth(month).split(" ")[0]
}

function dayAndMonth(month: string, day: number) {
  return `${day} ${monthName(month)}`
}

/** One plain sentence for the Accountant tab about the next scheduled email. */
export function nextAccountantPackText(input: {
  now: Date
  timeZone: string
  sendDay: number
  lastSentMonth: string | null
  isEnabled: boolean
  hasEmails: boolean
}) {
  if (!input.isEnabled) {
    return input.hasEmails
      ? "Off. Nothing goes to your accountant until you switch it on."
      : "Off. Add your accountant's email address, then switch it on."
  }
  if (!input.hasEmails) return "Add your accountant's email address."
  const today = studioToday(input.now, input.timeZone)
  const thisMonth = today.slice(0, 7)
  const lastMonth = shiftAccountantMonth(thisMonth, -1)
  if (input.lastSentMonth && input.lastSentMonth >= lastMonth) {
    return `${monthName(thisMonth)}'s pack goes on ${dayAndMonth(shiftAccountantMonth(thisMonth, 1), input.sendDay)}.`
  }
  if (Number(today.slice(8, 10)) >= input.sendDay) return `${monthName(lastMonth)}'s pack goes ${nextRunWords(input.now)}.`
  return `${monthName(lastMonth)}'s pack goes on ${dayAndMonth(thisMonth, input.sendDay)}.`
}

// ----------------------------------------------------------------------------- Files

/** Safe in every email program and file system: no slashes, colons, quotes or control characters. */
export function safePackFileName(name: string) {
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
  return (cleaned || "file").slice(0, 150)
}

export type PackFileKind = "sales" | "statement" | "costs" | "wages"

const PACK_FILE_EXTENSION: Record<PackFileKind, string> = { sales: "csv", statement: "html", costs: "csv", wages: "csv" }

/** "2026-10 Shapecrest - Donegal Town sales.csv" */
export function accountantPackFileName(month: string, ownerName: string, kind: PackFileKind) {
  return safePackFileName(`${month} ${ownerName} ${kind}.${PACK_FILE_EXTENSION[kind]}`)
}

/** Two receipts both called "receipt.pdf" become "receipt.pdf" and "receipt (2).pdf". */
export function uniquePackFileNames(names: readonly string[]) {
  const taken = new Set<string>()
  return names.map((original) => {
    const name = safePackFileName(original)
    if (!taken.has(name.toLowerCase())) {
      taken.add(name.toLowerCase())
      return name
    }
    const dot = name.lastIndexOf(".")
    const stem = dot > 0 ? name.slice(0, dot) : name
    const extension = dot > 0 ? name.slice(dot) : ""
    for (let copy = 2; ; copy += 1) {
      const candidate = `${stem} (${copy})${extension}`
      if (!taken.has(candidate.toLowerCase())) {
        taken.add(candidate.toLowerCase())
        return candidate
      }
    }
  })
}

export function attachmentBytes(content: Buffer | string) {
  return typeof content === "string" ? Buffer.byteLength(content, "utf8") : content.length
}

/**
 * Which receipts fit in the email. Receipts come oldest first; each one that still fits goes in,
 * one that doesn't is listed by name instead (a smaller, later one can still go in).
 */
export function planReceiptAttachments<T extends { sizeBytes: number }>(receipts: readonly T[], budgetBytes: number) {
  const attach: T[] = []
  const tooBig: T[] = []
  let left = Math.max(0, budgetBytes)
  for (const receipt of receipts) {
    const size = Math.max(0, receipt.sizeBytes || 0)
    if (size <= left) {
      attach.push(receipt)
      left -= size
    } else {
      tooBig.push(receipt)
    }
  }
  return { attach, tooBig, bytesLeft: left }
}

// ----------------------------------------------------------------------------- Figures per business

export type PackFigureLine = { label: string; value: string; strong?: boolean }

export type PackBusinessFigures = {
  businessKey: string
  name: string
  currency: string
  /** "summary" = profit report figures; "sales" = sales statement only; "none" = nothing recorded. */
  source: "summary" | "sales" | "none"
  lines: PackFigureLine[]
}

function money(minor: number, currency: string) {
  return formatMoneyMinor(minor, currency)
}

function refundValue(minor: number, currency: string) {
  return money(minor === 0 ? 0 : -Math.abs(minor), currency)
}

/**
 * One business's lines for the email body. The profit report's figures when it has any for the
 * month; otherwise just the sales lines from the sales statement. Always in the business's own
 * currency.
 */
export function packBusinessFigures(input: {
  business: Pick<AccountingBusiness, "key" | "name" | "currency">
  month: string
  salesTotals?: AccountantExportCurrencyTotals | null
  summaryRow?: AccountancyBusinessMonth | null
  receiptsAttached: number
}): PackBusinessFigures {
  const { business } = input
  const currency = business.currency
  const summary =
    input.summaryRow && input.summaryRow.month === input.month && input.summaryRow.currency === currency ? input.summaryRow : null
  const sales = input.salesTotals && input.salesTotals.currency === currency ? input.salesTotals : null
  const lines: PackFigureLine[] = []
  let source: PackBusinessFigures["source"] = "none"

  if (summary) {
    source = "summary"
    const otherCostsMinor = summary.costs.grossMinor - summary.costs.wagesMinor
    lines.push({ label: "Sales", value: money(summary.income.salesMinor, currency) })
    lines.push({ label: "Refunds", value: refundValue(summary.income.refundsMinor, currency) })
    lines.push({ label: "Net sales", value: money(summary.income.netMinor, currency), strong: true })
    lines.push({ label: "Costs (incl. VAT)", value: money(otherCostsMinor, currency) })
    lines.push({ label: "Wages", value: money(summary.costs.wagesMinor, currency) })
    lines.push({
      label: summary.income.vatMinor != null ? "Profit (VAT taken out)" : "Profit",
      value: money(summary.profitMinor, currency),
      strong: true,
    })
    if (summary.income.vatMinor != null) {
      lines.push({ label: "VAT on sales", value: money(summary.income.vatMinor, currency) })
      lines.push({ label: "VAT on costs", value: money(summary.costs.vatMinor, currency) })
      if (summary.vatToPayMinor != null) lines.push({ label: "VAT to pay", value: money(summary.vatToPayMinor, currency), strong: true })
    }
  } else if (sales) {
    source = "sales"
    lines.push({ label: `Sales (${sales.sales.count})`, value: money(sales.sales.minor, currency) })
    lines.push({ label: `Refunds (${sales.refunds.count})`, value: refundValue(sales.refunds.minor, currency) })
    lines.push({ label: "Net sales", value: money(sales.netMinor, currency), strong: true })
    if (sales.vat) lines.push({ label: `VAT on sales at ${sales.vat.ratePercent}%`, value: money(sales.vat.minor, currency) })
  } else {
    lines.push({ label: "Sales", value: money(0, currency) })
  }
  lines.push({ label: "Receipts attached", value: String(input.receiptsAttached) })
  return { businessKey: business.key, name: business.name, currency, source, lines }
}

// ----------------------------------------------------------------------------- The email

export type PackEmailInput = {
  studioName: string
  month: string
  accountantName: string | null
  branding: EmailBranding
  businesses: PackBusinessFigures[]
  attachmentNames: string[]
  /** Receipts left out because the email would be too big. */
  receiptsTooBig: string[]
  /** Receipts whose files could not be read from storage. */
  receiptsUnreadable: string[]
  /** Receipts that have no currency so are not counted under a business. */
  receiptsWithoutBusiness: number
  /** Receipt files actually attached (all businesses). */
  receiptsAttached?: number
  /** The Receipts tab in CURRENT (studio login needed), for receipts left out. */
  receiptsUrl?: string | null
  includeReceipts: boolean
  isTest: boolean
}

/** "Reformed Enniskillen (GBP)"; a name already in brackets becomes "Reformed (sterling, GBP)". */
export function businessTitle(business: Pick<PackBusinessFigures, "name" | "currency">) {
  const code = business.currency.toUpperCase()
  return business.name.endsWith(")") ? `${business.name.slice(0, -1)}, ${code})` : `${business.name} (${code})`
}

export function accountantPackSubject(input: { studioName: string; month: string; isTest: boolean }) {
  const subject = `${input.studioName}: accounts for ${formatAccountantMonth(input.month)}`
  return input.isTest ? `TEST - ${subject}` : subject
}

export function accountantPackFooter(studioName: string) {
  return `Sent by CURRENT for ${studioName}. Card fees are on the Stripe statement.`
}

export function buildAccountantPackEmail(input: PackEmailInput) {
  const theme = resolveEmailTheme(input.branding)
  const monthLabel = formatAccountantMonth(input.month)
  const subject = accountantPackSubject({ studioName: input.studioName, month: input.month, isTest: input.isTest })
  const parts: string[] = []

  if (input.isTest) {
    parts.push(emailNotice("TEST. Only you got this email. Your accountant has not been sent anything.", theme, "warning"))
  }
  parts.push(emailHeading(`${monthLabel} accounts`, theme))
  const name = input.accountantName?.trim()
  parts.push(emailParagraph(name ? `Hi ${name},` : "Hello,", theme))
  const attachedWhat =
    input.attachmentNames.length === 0
      ? null
      : input.includeReceipts && (input.receiptsAttached ?? 1) > 0
        ? "statements, spreadsheets and receipts"
        : "statements and spreadsheets"
  const businessWords =
    input.businesses.length > 1
      ? ` ${input.studioName} trades as ${input.businesses.length} businesses, so each has its own figures and files below. They are never added together.`
      : ""
  parts.push(
    emailParagraph(
      `Here are ${input.studioName}'s figures for ${monthLabel}.${attachedWhat ? ` The ${attachedWhat} are attached.` : ""}${businessWords}`,
      theme
    )
  )

  if (input.businesses.length === 0) {
    parts.push(emailParagraph(`No sales were recorded in CURRENT for ${monthLabel}.`, theme))
  }
  for (const business of input.businesses) {
    parts.push(
      emailDetails(
        business.lines.map((line) => ({ label: line.label, value: line.value })),
        theme,
        { title: businessTitle(business) }
      )
    )
    if (business.source === "sales") {
      parts.push(emailMuted("Costs and wages for this business aren't in CURRENT yet, so only sales are shown.", theme))
    }
  }

  if (input.includeReceipts && input.receiptsWithoutBusiness > 0) {
    parts.push(
      emailMuted(
        `${input.receiptsWithoutBusiness} more receipt${input.receiptsWithoutBusiness === 1 ? " is" : "s are"} attached without a business marked on ${input.receiptsWithoutBusiness === 1 ? "it" : "them"}.`,
        theme
      )
    )
  }
  const leftOut = input.receiptsTooBig.length + input.receiptsUnreadable.length
  if (input.receiptsTooBig.length > 0) {
    parts.push(
      emailNotice(
        `${input.receiptsTooBig.length} receipt${input.receiptsTooBig.length === 1 ? " was" : "s were"} too big to fit in this email: ${input.receiptsTooBig.join(", ")}`,
        theme
      )
    )
  }
  if (input.receiptsUnreadable.length > 0) {
    parts.push(
      emailNotice(
        `${input.receiptsUnreadable.length} receipt${input.receiptsUnreadable.length === 1 ? "" : "s"} could not be attached this time: ${input.receiptsUnreadable.join(", ")}`,
        theme
      )
    )
  }
  if (leftOut > 0) {
    parts.push(
      emailMuted(
        `${input.studioName} can download ${leftOut === 1 ? "it" : "them"} from the Receipts tab in CURRENT${input.receiptsUrl ? " (studio login needed)" : ""} and send ${leftOut === 1 ? "it" : "them"} on.`,
        theme
      )
    )
    if (input.receiptsUrl) parts.push(emailButton("Open the Receipts tab", input.receiptsUrl, theme))
  }
  if (input.attachmentNames.length > 0) {
    parts.push(emailMuted(`Attached: ${input.attachmentNames.join(", ")}`, theme))
  }

  const html = renderEmailShell({
    branding: input.branding,
    title: subject,
    preheader: `${input.studioName}'s figures for ${monthLabel}.`,
    contentHtml: parts.join(""),
    footerNote: accountantPackFooter(input.studioName),
  })
  return { subject, html, text: emailHtmlToText(html) }
}

// ----------------------------------------------------------------------------- Errors in plain words

/** What went wrong, in words an owner understands. The raw error goes to the server log. */
export function plainAccountantPackError(raw: unknown) {
  const message = raw instanceof Error ? raw.message : String(raw ?? "")
  if (/not configured/i.test(message)) return "Email sending isn't set up yet."
  if (/too (large|big)|size limit|exceeds|payload|\b413\b/i.test(message)) return "The email was too big to send. Try turning off receipts."
  if (/(invalid|not valid).*(to|email|recipient|address)|(to|recipient|address).*(invalid|not valid)/i.test(message)) {
    return "An email address wasn't accepted. Check the addresses for typos."
  }
  if (/rate.?limit|\b429\b|too many requests/i.test(message)) return "The email service was busy. Please try again later."
  if (/verified sender|domain/i.test(message)) return "Your studio's email address isn't ready to send from yet."
  return "The email could not be sent. Please try again later."
}
