import { COST_CATEGORY_LABELS, type CostCategory } from "./money"

// Receipts: the rules for naming, filing and reading a receipt, kept free of the database and
// storage so scripts/tests/accountancy-receipts-logic.ts can check them.
//
// A receipt is filed as "<date> <Type> - <Supplier>.<ext>" in a folder per month, e.g.
// accountancy/<studio>/receipts/2026-11/<id>/2026-11-03 Rent - Main Street Properties.jpg

export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024
/** Images the reader can send to the AI as they are (the API takes up to ~5 MB once encoded). */
export const RECEIPT_AI_IMAGE_MAX_BYTES = Math.floor(3.7 * 1024 * 1024)
/**
 * The small JPEG a phone makes of a photo, for reading only. It is posted to our own route as
 * base64, so it must stay well under Vercel's ~4.5 MB request limit (3 MB -> ~4 MB of base64).
 */
export const RECEIPT_READING_COPY_MAX_BYTES = 3 * 1024 * 1024
export const RECEIPT_FILE_NAME_MAX = 100

export const RECEIPT_MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
}

export const RECEIPT_MIME_TYPES = Object.keys(RECEIPT_MIME_EXTENSIONS)
/** What the AI reader can look at directly. */
export const RECEIPT_AI_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"])

const EXTENSION_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
}

/** The file's type from what the browser said, else its extension (phones sometimes send no type). */
export function normalizeReceiptMimeType(type: string | null | undefined, fileName: string | null | undefined): string | null {
  const given = String(type ?? "").split(";")[0].trim().toLowerCase()
  if (given === "image/jpg" || given === "image/pjpeg") return "image/jpeg"
  if (RECEIPT_MIME_EXTENSIONS[given]) return given
  const extension = String(fileName ?? "").toLowerCase().split(".").pop() ?? ""
  if ((!given || given === "application/octet-stream") && EXTENSION_MIME[extension]) return EXTENSION_MIME[extension]
  return null
}

/** The real type from the file's first bytes; null when it is not a picture or PDF we take. */
export function sniffReceiptMimeType(bytes: Uint8Array): string | null {
  const at = (index: number) => bytes[index] ?? -1
  const ascii = (start: number, length: number) => String.fromCharCode(...Array.from(bytes.subarray(start, start + length)))
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg"
  if (at(0) === 0x89 && ascii(1, 3) === "PNG") return "image/png"
  if (ascii(0, 4) === "GIF8") return "image/gif"
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp"
  if (ascii(0, 5) === "%PDF-") return "application/pdf"
  if (ascii(4, 4) === "ftyp") {
    const brand = ascii(8, 4)
    if (["heic", "heix", "hevc", "heim", "heis"].includes(brand)) return "image/heic"
    if (["mif1", "msf1", "heif"].includes(brand)) return "image/heif"
  }
  return null
}

/** Short words for file names; OTHER means we don't know the type, so it is just "Receipt". */
const FILE_TYPE_WORDS: Record<CostCategory, string> = {
  RENT: "Rent",
  RATES: "Rates",
  UTILITIES: "Utilities",
  WAGES: "Wages",
  INSURANCE: "Insurance",
  EQUIPMENT: "Equipment",
  MAINTENANCE: "Repairs",
  MARKETING: "Marketing",
  SOFTWARE: "Software",
  PROFESSIONAL_FEES: "Fees",
  BANK_AND_CARD_FEES: "Bank fees",
  SUPPLIES: "Supplies",
  TRAVEL: "Travel",
  LOAN: "Loan",
  TAX: "Tax",
  OTHER: "Receipt",
}

export const COST_CATEGORIES = Object.keys(COST_CATEGORY_LABELS) as CostCategory[]

export function isCostCategory(value: unknown): value is CostCategory {
  return typeof value === "string" && (COST_CATEGORIES as string[]).includes(value)
}

/** Letters, numbers and a few safe marks only, so the name works in storage, zips and Windows. */
export function safeFileNamePart(value: string | null | undefined) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 &'(),.-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.,-]+|[\s.,-]+$/g, "")
}

/** "2026-11-03 Rent - Main Street Properties.jpg"; "Receipt" when the type is unknown, no supplier when unknown. */
export function buildReceiptFileName(input: {
  date: string
  category: string | null | undefined
  supplier: string | null | undefined
  extension: string
}) {
  const extension = safeFileNamePart(input.extension).replace(/[^A-Za-z0-9]/g, "").toLowerCase() || "jpg"
  const type = isCostCategory(input.category) ? FILE_TYPE_WORDS[input.category] : "Receipt"
  const head = `${input.date} ${type}`
  const tail = `.${extension}`
  let supplier = safeFileNamePart(input.supplier)
  const room = RECEIPT_FILE_NAME_MAX - head.length - tail.length - 3
  if (supplier.length > room) supplier = supplier.slice(0, Math.max(0, room)).replace(/[\s.,&'(-]+$/g, "")
  return supplier ? `${head} - ${supplier}${tail}` : `${head}${tail}`
}

export function receiptExtension(mimeType: string, originalFileName?: string | null) {
  const known = RECEIPT_MIME_EXTENSIONS[mimeType]
  if (known) return known
  const fromName = String(originalFileName ?? "").toLowerCase().split(".").pop() ?? ""
  return /^[a-z0-9]{2,5}$/.test(fromName) ? fromName : "bin"
}

/** YYYY-MM folder for a YYYY-MM-DD date. */
export function folderMonthOf(date: string) {
  return date.slice(0, 7)
}

/** Where receipt files live in the private storage bucket: one folder per studio per month. */
export function receiptStoragePath(studioId: string, folderMonth: string, receiptId: string, fileName: string) {
  return `accountancy/${studioId}/receipts/${folderMonth}/${receiptId}/${fileName}`
}

/** Where a fresh upload waits until it has been read and filed. */
export function incomingReceiptPrefix(studioId: string) {
  return `accountancy/${studioId}/receipts/incoming/`
}

export function incomingReceiptPath(studioId: string, token: string, originalFileName: string, mimeType: string) {
  const base = safeFileNamePart(originalFileName.replace(/\.[^.]*$/, "")).replace(/[^A-Za-z0-9-]+/g, "-").slice(0, 40) || "receipt"
  return `${incomingReceiptPrefix(studioId)}${token}/${base}.${receiptExtension(mimeType, originalFileName)}`
}

export function isIncomingReceiptPath(studioId: string, path: unknown): path is string {
  if (typeof path !== "string" || path.includes("..") || path.includes("//")) return false
  const prefix = incomingReceiptPrefix(studioId)
  return path.startsWith(prefix) && /^[A-Za-z0-9_-]+\/[A-Za-z0-9-]+\.[a-z0-9]+$/.test(path.slice(prefix.length))
}

// --- Dates ---------------------------------------------------------------------------------------

/** YYYY-MM-DD in a time zone. */
export function dateInTimeZone(at: Date, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at)
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ""
    return `${get("year")}-${get("month")}-${get("day")}`
  } catch {
    return at.toISOString().slice(0, 10)
  }
}

function isRealDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** A date the owner may type: a real date from 2000 up to a year ahead (stops "0202" typos). */
export function isAcceptableManualReceiptDate(value: unknown, today: string): value is string {
  if (typeof value !== "string" || !isRealDate(value) || !isRealDate(today) || value < "2000-01-01") return false
  const yearAhead = new Date(`${today}T00:00:00Z`)
  yearAhead.setUTCFullYear(yearAhead.getUTCFullYear() + 1)
  return value <= yearAhead.toISOString().slice(0, 10)
}

/** A receipt date we believe: a real date, no more than 2 days ahead and no older than 2 years. */
export function isPlausibleReceiptDate(value: unknown, today: string): value is string {
  if (typeof value !== "string" || !isRealDate(value) || !isRealDate(today)) return false
  const day = 24 * 60 * 60 * 1000
  const diff = new Date(`${value}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()
  return diff <= 2 * day && diff >= -731 * day
}

// --- Photo date (EXIF) ---------------------------------------------------------------------------

/**
 * When a JPEG photo was taken, from its EXIF block: DateTimeOriginal, else DateTimeDigitized,
 * else the plain DateTime. Returns YYYY-MM-DD (the camera's own local date) or null.
 */
export function readExifPhotoDate(bytes: Uint8Array): string | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let offset = 2
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null
    const marker = bytes[offset + 1]
    if (marker === 0xff) {
      offset += 1
      continue
    }
    // Start of scan / end of image: no metadata after this point.
    if (marker === 0xda || marker === 0xd9) return null
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2
      continue
    }
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3]
    if (length < 2) return null
    const start = offset + 4
    const end = Math.min(offset + 2 + length, bytes.length)
    if (marker === 0xe1 && end - start > 14 && String.fromCharCode(...Array.from(bytes.subarray(start, start + 6))) === "Exif\0\0") {
      const found = readTiffDate(bytes.subarray(start + 6, end))
      if (found) return found
    }
    offset = offset + 2 + length
  }
  return null
}

function readTiffDate(tiff: Uint8Array): string | null {
  if (tiff.length < 8) return null
  const little = tiff[0] === 0x49 && tiff[1] === 0x49
  const big = tiff[0] === 0x4d && tiff[1] === 0x4d
  if (!little && !big) return null
  const u16 = (at: number) => (at + 2 > tiff.length ? -1 : little ? tiff[at] | (tiff[at + 1] << 8) : (tiff[at] << 8) | tiff[at + 1])
  const u32 = (at: number) =>
    at + 4 > tiff.length
      ? -1
      : little
        ? (tiff[at] | (tiff[at + 1] << 8) | (tiff[at + 2] << 16) | (tiff[at + 3] << 24)) >>> 0
        : ((tiff[at] << 24) | (tiff[at + 1] << 16) | (tiff[at + 2] << 8) | tiff[at + 3]) >>> 0
  if (u16(2) !== 42) return null

  type Entry = { type: number; count: number; valueAt: number }
  const readIfd = (ifdOffset: number) => {
    const entries = new Map<number, Entry>()
    const count = u16(ifdOffset)
    if (ifdOffset <= 0 || count < 0 || count > 500) return entries
    for (let index = 0; index < count; index += 1) {
      const at = ifdOffset + 2 + index * 12
      if (at + 12 > tiff.length) break
      entries.set(u16(at), { type: u16(at + 2), count: u32(at + 4), valueAt: at + 8 })
    }
    return entries
  }
  const asciiValue = (entry: Entry | undefined) => {
    if (!entry || entry.type !== 2 || entry.count < 10 || entry.count > 64) return null
    const at = entry.count > 4 ? u32(entry.valueAt) : entry.valueAt
    if (at < 0 || at + entry.count > tiff.length) return null
    return String.fromCharCode(...Array.from(tiff.subarray(at, at + entry.count))).replace(/\0+$/, "")
  }
  const toDate = (value: string | null) => {
    const match = value?.match(/^(\d{4})[:-](\d{2})[:-](\d{2})/)
    if (!match) return null
    const date = `${match[1]}-${match[2]}-${match[3]}`
    return isRealDate(date) ? date : null
  }

  const ifd0 = readIfd(u32(4))
  const exifPointer = ifd0.get(0x8769)
  const exif = exifPointer ? readIfd(u32(exifPointer.valueAt)) : new Map<number, Entry>()
  return toDate(asciiValue(exif.get(0x9003))) ?? toDate(asciiValue(exif.get(0x9004))) ?? toDate(asciiValue(ifd0.get(0x0132)))
}

// --- AI reading ----------------------------------------------------------------------------------

export type AiReceiptReading = {
  date: string | null
  supplier: string | null
  totalMinor: number | null
  vatMinor: number | null
  /** lower-case "eur" / "gbp", or null */
  currency: string | null
  category: CostCategory
  /** Things the AI said that we threw away, for readDetails. */
  ignored: string[]
}

export const AI_RECEIPT_CURRENCIES = ["EUR", "GBP"] as const

/** The JSON shape asked of the AI (structured output). */
export const AI_RECEIPT_SCHEMA = {
  type: "object",
  properties: {
    date: { anyOf: [{ type: "string" }, { type: "null" }] },
    supplier: { anyOf: [{ type: "string" }, { type: "null" }] },
    total: { anyOf: [{ type: "number" }, { type: "null" }] },
    vat: { anyOf: [{ type: "number" }, { type: "null" }] },
    currency: { anyOf: [{ type: "string", enum: [...AI_RECEIPT_CURRENCIES] }, { type: "null" }] },
    category: { type: "string", enum: COST_CATEGORIES },
  },
  required: ["date", "supplier", "total", "vat", "currency", "category"],
  additionalProperties: false,
} as const

export function buildAiReceiptPrompt(today: string) {
  const categories = COST_CATEGORIES.map((key) => `${key} (${COST_CATEGORY_LABELS[key]})`).join(", ")
  return [
    "This is a photo or PDF of a receipt or invoice for a small fitness studio in Ireland or Northern Ireland.",
    `Today is ${today}. Dates on Irish and UK receipts are written day first: 03/11/2026 is 3 November 2026.`,
    "Reply with only a JSON object with these keys:",
    '- "date": the date of the purchase or invoice as YYYY-MM-DD, or null if you cannot see one.',
    '- "supplier": the shop or company that was paid, as written on the receipt (short, no address), or null.',
    '- "total": the total paid including VAT as a number like 12.5, or null.',
    '- "vat": the VAT amount included in the total as a number, or null if none is shown.',
    '- "currency": "EUR" or "GBP", or null if you cannot tell.',
    `- "category": the best fit of: ${categories}. Use OTHER if unsure.`,
    "Do not guess numbers you cannot read.",
  ].join("\n")
}

function cleanSupplier(value: unknown) {
  if (typeof value !== "string") return null
  const text = value.replace(/\s+/g, " ").trim().slice(0, 80).trim()
  return text.length >= 2 ? text : null
}

function toMinor(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[£€,\s]/g, "")) : value
  if (typeof number !== "number" || !Number.isFinite(number) || number <= 0 || number >= 1_000_000) return null
  return Math.round(number * 100)
}

/** The AI's reply, checked hard: anything malformed or implausible is dropped, never trusted. */
export function parseAiReceiptReply(text: string, today: string): AiReceiptReading | null {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start === -1 || end <= start) return null
  let raw: unknown
  try {
    raw = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const reply = raw as Record<string, unknown>
  const ignored: string[] = []

  let date: string | null = null
  if (reply.date != null) {
    if (isPlausibleReceiptDate(reply.date, today)) date = reply.date
    else ignored.push(`date:${String(reply.date).slice(0, 20)}`)
  }

  let currency: string | null = null
  if (reply.currency != null) {
    const code = String(reply.currency).trim().toUpperCase()
    if ((AI_RECEIPT_CURRENCIES as readonly string[]).includes(code)) currency = code.toLowerCase()
    else ignored.push(`currency:${code.slice(0, 8)}`)
  }

  const totalMinor = toMinor(reply.total)
  if (reply.total != null && totalMinor === null) ignored.push("total")
  let vatMinor = reply.vat === 0 ? 0 : toMinor(reply.vat)
  if (reply.vat != null && vatMinor === null) ignored.push("vat")
  if (vatMinor !== null && (totalMinor === null || vatMinor > totalMinor)) {
    ignored.push("vat")
    vatMinor = null
  }

  const category = isCostCategory(reply.category) ? reply.category : "OTHER"
  return { date, supplier: cleanSupplier(reply.supplier), totalMinor, vatMinor, currency, category, ignored }
}

// --- Putting it together -------------------------------------------------------------------------

export type ReceiptProblem = "no_date" | "photo_date" | "no_business" | "currency_mismatch" | "read_failed"

export const RECEIPT_PROBLEM_WORDS: Record<ReceiptProblem, string> = {
  no_date: "We couldn't read the date, so we used the day it was added. Check the date.",
  photo_date: "We couldn't read the date, so we used the day the photo was taken. Check the date.",
  no_business: "Which business is this for?",
  currency_mismatch: "The receipt's money doesn't match the business. Check the business and total.",
  read_failed: "We couldn't read this receipt.",
}

/** Problems that need the owner to look: every date that wasn't read off the receipt itself. */
export const RECEIPT_PROBLEMS_TO_CHECK: ReceiptProblem[] = ["no_date", "photo_date", "no_business", "currency_mismatch", "read_failed"]

export type ReceiptDecision = {
  receiptDate: string
  folderMonth: string
  readStatus: "READ" | "NEEDS_CHECK" | "FAILED"
  readSource: "ai" | "photo" | "upload"
  supplier: string | null
  category: CostCategory
  totalMinor: number | null
  vatMinor: number | null
  currency: string | null
  problems: ReceiptProblem[]
}

/** Which business (currency) a receipt belongs to. */
export function chooseReceiptCurrency(aiCurrency: string | null, businessCurrencies: readonly string[]) {
  const currencies = [...new Set(businessCurrencies.map((code) => code.toLowerCase()))]
  if (aiCurrency && currencies.includes(aiCurrency)) return { currency: aiCurrency, mismatch: false }
  if (currencies.length === 1) return { currency: currencies[0], mismatch: Boolean(aiCurrency) }
  return { currency: null, mismatch: false }
}

/**
 * The date: the AI's reading, else when the photo was taken, else the day it was uploaded (flagged).
 * The business: the AI's currency if it is one of the studio's, else the only business, else flagged.
 */
export function decideReceipt(input: {
  ai: AiReceiptReading | null
  /** The AI was asked but failed (not just switched off or skipped). */
  aiFailed: boolean
  photoDate: string | null
  uploadDate: string
  today: string
  businessCurrencies: readonly string[]
}): ReceiptDecision {
  const problems: ReceiptProblem[] = []
  const photoDate = isPlausibleReceiptDate(input.photoDate, input.today) ? input.photoDate : null
  let receiptDate: string
  let readSource: ReceiptDecision["readSource"]
  if (input.ai?.date) {
    receiptDate = input.ai.date
    readSource = "ai"
  } else if (photoDate) {
    receiptDate = photoDate
    readSource = "photo"
    problems.push("photo_date")
  } else {
    receiptDate = input.uploadDate
    readSource = "upload"
    problems.push(input.aiFailed ? "read_failed" : "no_date")
  }

  const { currency, mismatch } = chooseReceiptCurrency(input.ai?.currency ?? null, input.businessCurrencies)
  if (!currency) problems.push("no_business")
  if (mismatch) problems.push("currency_mismatch")

  const needsCheck = problems.some((problem) => RECEIPT_PROBLEMS_TO_CHECK.includes(problem))
  const readStatus = problems.includes("read_failed") ? "FAILED" : needsCheck ? "NEEDS_CHECK" : "READ"
  return {
    receiptDate,
    folderMonth: folderMonthOf(receiptDate),
    readStatus,
    readSource,
    supplier: input.ai?.supplier ?? null,
    category: input.ai?.category ?? "OTHER",
    totalMinor: input.ai?.totalMinor ?? null,
    vatMinor: input.ai?.vatMinor ?? null,
    currency,
    problems,
  }
}

/** Problems still open after the owner edits a receipt by hand. */
export function problemsAfterEdit(input: { hasDate: boolean; currency: string | null; businessCurrencies: readonly string[] }) {
  const problems: ReceiptProblem[] = []
  if (!input.hasDate) problems.push("no_date")
  const currencies = input.businessCurrencies.map((code) => code.toLowerCase())
  if (!input.currency || (currencies.length > 0 && !currencies.includes(input.currency))) problems.push("no_business")
  return problems
}

export function readProblems(details: unknown): ReceiptProblem[] {
  if (!details || typeof details !== "object") return []
  const list = (details as { problems?: unknown }).problems
  return Array.isArray(list) ? list.filter((item): item is ReceiptProblem => typeof item === "string" && item in RECEIPT_PROBLEM_WORDS) : []
}
