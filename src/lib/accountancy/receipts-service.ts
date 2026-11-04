import { randomBytes } from "node:crypto"
import type { AccountingPaymentMethod, AccountingReceipt, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveStudioTimeZone } from "@/lib/timezone"
import { loadStudioBusinesses } from "./load-businesses"
import { PAYMENT_METHOD_LABELS, parseDateOnly, parseMoneyInput, toDateOnly } from "./money"
import {
  buildReceiptFileName,
  dateInTimeZone,
  folderMonthOf,
  incomingReceiptPath,
  isAcceptableManualReceiptDate,
  isCostCategory,
  isIncomingReceiptPath,
  normalizeReceiptMimeType,
  problemsAfterEdit,
  RECEIPT_MAX_BYTES,
  RECEIPT_PROBLEM_WORDS,
  RECEIPT_READING_COPY_MAX_BYTES,
  readProblems,
  receiptExtension,
  receiptStoragePath,
  sniffReceiptMimeType,
} from "./receipt-logic"
import { readReceipt } from "./receipt-reading"
import { deleteReceiptObject, moveReceiptObject, RECEIPT_BUCKET, readReceiptFile, signReceiptUpload } from "./receipt-store"

// Everything the Receipts API routes do, so each route stays a few lines.

export class ReceiptError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

export type ReceiptView = {
  id: string
  fileName: string
  originalFileName: string
  mimeType: string
  sizeBytes: number
  folderMonth: string
  receiptDate: string | null
  supplier: string | null
  category: string
  totalMinor: number | null
  vatMinor: number | null
  currency: string | null
  readStatus: string
  readSource: string | null
  needsCheck: boolean
  checkReasons: string[]
  expenseId: string | null
  createdAt: string
}

type ReceiptWithExpense = AccountingReceipt & { expense: { id: string } | null }

export function toReceiptView(receipt: ReceiptWithExpense): ReceiptView {
  const needsCheck = receipt.readStatus === "NEEDS_CHECK" || receipt.readStatus === "FAILED" || receipt.readStatus === "PENDING"
  const problems = readProblems(receipt.readDetails)
  return {
    id: receipt.id,
    fileName: receipt.fileName,
    originalFileName: receipt.originalFileName,
    mimeType: receipt.mimeType,
    sizeBytes: receipt.sizeBytes,
    folderMonth: receipt.folderMonth,
    receiptDate: receipt.receiptDate ? toDateOnly(receipt.receiptDate) : null,
    supplier: receipt.supplier,
    category: receipt.category,
    totalMinor: receipt.totalMinor,
    vatMinor: receipt.vatMinor,
    currency: receipt.currency,
    readStatus: receipt.readStatus,
    readSource: receipt.readSource,
    needsCheck,
    // What the owner should look at; nothing once they have checked and saved it.
    checkReasons: needsCheck ? problems.map((problem) => RECEIPT_PROBLEM_WORDS[problem]) : [],
    expenseId: receipt.expense?.id ?? null,
    createdAt: receipt.createdAt.toISOString(),
  }
}

const withExpense = { expense: { select: { id: true } } } as const

async function loadStudioContext(studioId: string) {
  const [studio, { businesses }] = await Promise.all([
    db.studio.findUnique({ where: { id: studioId }, select: { timezone: true, country: true } }),
    loadStudioBusinesses(studioId),
  ])
  const timeZone = resolveStudioTimeZone({ studioTimeZone: studio?.timezone, country: studio?.country })
  return { timeZone, businessCurrencies: businesses.map((business) => business.currency), today: dateInTimeZone(new Date(), timeZone) }
}

async function findReceipt(studioId: string, receiptId: string) {
  const receipt = await db.accountingReceipt.findFirst({ where: { id: receiptId, studioId }, include: withExpense })
  if (!receipt) throw new ReceiptError("Receipt not found", 404)
  return receipt
}

// --- Listing -------------------------------------------------------------------------------------

export async function listReceiptMonths(studioId: string) {
  const [months, flagged] = await Promise.all([
    db.accountingReceipt.groupBy({ by: ["folderMonth"], where: { studioId }, _count: { _all: true }, orderBy: { folderMonth: "desc" } }),
    db.accountingReceipt.findMany({
      where: { studioId, readStatus: { in: ["NEEDS_CHECK", "FAILED", "PENDING"] } },
      include: withExpense,
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ])
  return {
    months: months.map((row) => ({ month: row.folderMonth, count: row._count._all })),
    toCheck: flagged.map(toReceiptView),
  }
}

export async function listReceiptsInMonth(studioId: string, month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new ReceiptError("Pick a month")
  const rows = await db.accountingReceipt.findMany({
    where: { studioId, folderMonth: month },
    include: withExpense,
    orderBy: [{ receiptDate: "desc" }, { createdAt: "desc" }],
  })
  return rows.map(toReceiptView)
}

// --- Uploading and reading -----------------------------------------------------------------------

export async function startReceiptUpload(studioId: string, body: unknown) {
  const input = (body ?? {}) as { fileName?: unknown; contentType?: unknown; size?: unknown }
  const fileName = typeof input.fileName === "string" ? input.fileName.trim().slice(0, 200) : ""
  const size = typeof input.size === "number" ? input.size : NaN
  const mimeType = normalizeReceiptMimeType(typeof input.contentType === "string" ? input.contentType : "", fileName)
  if (!fileName || !Number.isFinite(size) || size <= 0) throw new ReceiptError("No file chosen")
  if (!mimeType) throw new ReceiptError("Only photos and PDFs can be added as receipts")
  if (size > RECEIPT_MAX_BYTES) throw new ReceiptError("This file is bigger than 10 MB")
  const path = incomingReceiptPath(studioId, `${Date.now()}-${randomBytes(6).toString("hex")}`, fileName, mimeType)
  const signed = await signReceiptUpload(path)
  return { ...signed, mimeType }
}

function decodeReadingCopy(value: unknown) {
  if (typeof value !== "string" || value.length === 0 || value.length > Math.ceil((RECEIPT_READING_COPY_MAX_BYTES * 4) / 3) + 4) return null
  const bytes = Buffer.from(value.replace(/^data:image\/jpeg;base64,/, ""), "base64")
  return sniffReceiptMimeType(bytes) === "image/jpeg" && bytes.length <= RECEIPT_READING_COPY_MAX_BYTES ? new Uint8Array(bytes) : null
}

/** Read an uploaded receipt, rename it and file it in its month's folder. */
export async function registerReceipt(owner: { studioId: string; userId: string }, body: unknown) {
  const input = (body ?? {}) as { path?: unknown; originalFileName?: unknown; readingCopy?: unknown; locationId?: unknown }
  const { studioId } = owner
  if (!isIncomingReceiptPath(studioId, input.path)) throw new ReceiptError("Upload not found", 404)
  const incomingPath = input.path
  // The same upload sent twice (a retry after a slow reply): give back the receipt already made,
  // whether it is still waiting in "incoming" or has been filed already.
  const existing = await db.accountingReceipt.findFirst({
    where: {
      studioId,
      OR: [{ storagePath: incomingPath }, { readDetails: { path: ["incomingPath"], equals: incomingPath } }],
    },
    include: withExpense,
  })
  if (existing) return toReceiptView(existing)

  let bytes: Buffer
  try {
    bytes = await readReceiptFile({ storageBucket: RECEIPT_BUCKET, storagePath: incomingPath })
  } catch {
    throw new ReceiptError("We couldn't find the uploaded file. Please try again.", 404)
  }
  const mimeType = sniffReceiptMimeType(bytes)
  if (!mimeType || bytes.length > RECEIPT_MAX_BYTES) {
    await deleteReceiptObject(RECEIPT_BUCKET, incomingPath).catch(() => undefined)
    throw new ReceiptError(mimeType ? "This file is bigger than 10 MB" : "Only photos and PDFs can be added as receipts")
  }

  const originalFileName =
    typeof input.originalFileName === "string" && input.originalFileName.trim() ? input.originalFileName.trim().slice(0, 200) : "receipt"
  const context = await loadStudioContext(studioId)
  const uploadDate = context.today
  const locationId = typeof input.locationId === "string" && input.locationId ? input.locationId : null
  const location = locationId ? await db.location.findFirst({ where: { id: locationId, studioId }, select: { id: true } }) : null

  // Save it first so nothing is lost if reading or filing stops half way; it shows under "Check these".
  const receipt = await db.accountingReceipt.create({
    data: {
      studioId,
      locationId: location?.id ?? null,
      uploadedById: owner.userId,
      storageBucket: RECEIPT_BUCKET,
      storagePath: incomingPath,
      originalFileName,
      fileName: originalFileName,
      mimeType,
      sizeBytes: bytes.length,
      folderMonth: folderMonthOf(uploadDate),
      readStatus: "PENDING",
      readDetails: { incomingPath } as Prisma.InputJsonValue,
    },
  })

  const reading = await readReceipt({
    bytes: new Uint8Array(bytes),
    mimeType,
    readingCopy: decodeReadingCopy(input.readingCopy),
    today: context.today,
    uploadDate,
    businessCurrencies: context.businessCurrencies,
  })
  const fileName = buildReceiptFileName({
    date: reading.receiptDate,
    category: reading.category,
    supplier: reading.supplier,
    extension: receiptExtension(mimeType, originalFileName),
  })
  const finalPath = receiptStoragePath(studioId, reading.folderMonth, receipt.id, fileName)
  let storagePath = incomingPath
  try {
    await moveReceiptObject(RECEIPT_BUCKET, incomingPath, finalPath)
    storagePath = finalPath
  } catch (error) {
    // The file is safe where it is; it can be filed again when the details are next saved.
    console.warn(`[accountancy] receipt ${receipt.id} not moved to its folder: ${error instanceof Error ? error.message : "unknown"}`)
  }

  const saved = await db.accountingReceipt.update({
    where: { id: receipt.id },
    data: {
      storagePath,
      fileName,
      folderMonth: reading.folderMonth,
      receiptDate: parseDateOnly(reading.receiptDate),
      supplier: reading.supplier,
      category: reading.category,
      totalMinor: reading.totalMinor,
      vatMinor: reading.vatMinor,
      currency: reading.currency,
      readStatus: reading.readStatus,
      readSource: reading.readSource,
      readDetails: { ...reading.details, incomingPath } as Prisma.InputJsonValue,
    },
    include: withExpense,
  })
  return toReceiptView(saved)
}

// --- Editing -------------------------------------------------------------------------------------

/** Rename and move the stored file so it always matches the receipt's date, type and supplier. */
async function refile(receipt: AccountingReceipt, next: { receiptDate: string; category: string; supplier: string | null }) {
  const fileName = buildReceiptFileName({
    date: next.receiptDate,
    category: next.category,
    supplier: next.supplier,
    extension: receiptExtension(receipt.mimeType, receipt.originalFileName),
  })
  const folderMonth = folderMonthOf(next.receiptDate)
  const storagePath = receiptStoragePath(receipt.studioId, folderMonth, receipt.id, fileName)
  if (storagePath !== receipt.storagePath) {
    try {
      await moveReceiptObject(receipt.storageBucket, receipt.storagePath, storagePath)
    } catch {
      throw new ReceiptError("We couldn't move the file to its new folder. Please try again.", 502)
    }
  }
  return { fileName, folderMonth, storagePath }
}

export async function updateReceipt(studioId: string, receiptId: string, body: unknown) {
  const receipt = await findReceipt(studioId, receiptId)
  const input = (body ?? {}) as Record<string, unknown>
  const context = await loadStudioContext(studioId)

  const receiptDate = "receiptDate" in input ? parseDateOnly(input.receiptDate) : receipt.receiptDate
  if ("receiptDate" in input && !receiptDate) throw new ReceiptError("Pick the date on the receipt")
  if ("receiptDate" in input && !isAcceptableManualReceiptDate(input.receiptDate, context.today)) {
    throw new ReceiptError("That date doesn't look right. Check the year.")
  }
  const supplier =
    "supplier" in input ? (typeof input.supplier === "string" && input.supplier.trim() ? input.supplier.trim().slice(0, 120) : null) : receipt.supplier
  const category = "category" in input ? (isCostCategory(input.category) ? input.category : null) : receipt.category
  if (!category) throw new ReceiptError("Pick a type")
  let currency = receipt.currency
  if ("currency" in input) {
    currency = typeof input.currency === "string" && input.currency ? input.currency.toLowerCase() : null
    if (currency && !context.businessCurrencies.includes(currency)) throw new ReceiptError("Pick one of your businesses")
  }
  const moneyCurrency = currency ?? context.businessCurrencies[0] ?? "eur"
  // `total` and `vat` are amounts as typed ("12.50"); stored in cents/pence.
  const readMoney = (key: "total" | "vat", field: "totalMinor" | "vatMinor", label: string) => {
    if (!(key in input)) return receipt[field]
    const value = input[key]
    if (value === null || value === "") return null
    const minor = parseMoneyInput(value, moneyCurrency)
    if (minor === null || minor < 0) throw new ReceiptError(`The ${label} isn't an amount of money`)
    return minor
  }
  const totalMinor = readMoney("total", "totalMinor", "total")
  const vatMinor = readMoney("vat", "vatMinor", "VAT")
  if (vatMinor !== null && totalMinor !== null && vatMinor > totalMinor) throw new ReceiptError("The VAT can't be more than the total")

  const dateText = receiptDate ? toDateOnly(receiptDate) : null
  const filed = dateText ? await refile(receipt, { receiptDate: dateText, category, supplier }) : null
  const problems = problemsAfterEdit({ hasDate: Boolean(dateText), currency, businessCurrencies: context.businessCurrencies })
  const dateChanged = "receiptDate" in input && dateText !== (receipt.receiptDate ? toDateOnly(receipt.receiptDate) : null)
  const previousDetails = receipt.readDetails && typeof receipt.readDetails === "object" ? (receipt.readDetails as Record<string, unknown>) : {}

  try {
    const saved = await db.accountingReceipt.update({
      where: { id: receipt.id },
      data: {
        ...(filed ?? {}),
        receiptDate,
        supplier,
        category,
        currency,
        totalMinor,
        vatMinor,
        readStatus: problems.length === 0 ? "CONFIRMED" : "NEEDS_CHECK",
        readSource: dateChanged || receipt.readSource === "upload" ? "manual" : receipt.readSource,
        readDetails: { ...previousDetails, problems } as Prisma.InputJsonValue,
      },
      include: withExpense,
    })
    return toReceiptView(saved)
  } catch (error) {
    if (filed && filed.storagePath !== receipt.storagePath) {
      await moveReceiptObject(receipt.storageBucket, filed.storagePath, receipt.storagePath).catch(() => undefined)
    }
    throw error
  }
}

/**
 * Try reading a receipt again (e.g. after the AI was down). `readingCopy` is a small JPEG the
 * browser made of a big or HEIC photo. A date the owner typed is only replaced by one read off the
 * receipt itself; if nothing better is found the receipt is left as it was (`found: false`).
 */
export async function rereadReceipt(studioId: string, receiptId: string, body: unknown) {
  const receipt = await findReceipt(studioId, receiptId)
  const input = (body ?? {}) as { readingCopy?: unknown }
  const context = await loadStudioContext(studioId)
  const bytes = await readReceiptFile(receipt).catch(() => {
    throw new ReceiptError("We couldn't open the file", 404)
  })
  const currentDate = receipt.receiptDate ? toDateOnly(receipt.receiptDate) : null
  const reading = await readReceipt({
    bytes: new Uint8Array(bytes),
    mimeType: receipt.mimeType,
    readingCopy: decodeReadingCopy(input.readingCopy),
    today: context.today,
    uploadDate: currentDate ?? dateInTimeZone(receipt.createdAt, context.timeZone),
    businessCurrencies: context.businessCurrencies,
  })
  const ownerDated = receipt.readSource === "manual" && currentDate
  const nothingBetter = reading.readSource === "upload" || (reading.readSource === "photo" && receipt.readSource === "photo")
  if (currentDate && (nothingBetter || (ownerDated && reading.readSource !== "ai"))) {
    return { receipt: toReceiptView(receipt), found: false }
  }
  const filed = await refile(receipt, { receiptDate: reading.receiptDate, category: reading.category, supplier: reading.supplier ?? receipt.supplier })
  const previousDetails = receipt.readDetails && typeof receipt.readDetails === "object" ? (receipt.readDetails as Record<string, unknown>) : {}
  try {
    const saved = await db.accountingReceipt.update({
      where: { id: receipt.id },
      data: {
        ...filed,
        receiptDate: parseDateOnly(reading.receiptDate),
        supplier: reading.supplier ?? receipt.supplier,
        category: reading.category === "OTHER" ? receipt.category : reading.category,
        totalMinor: reading.totalMinor ?? receipt.totalMinor,
        vatMinor: reading.vatMinor ?? receipt.vatMinor,
        currency: reading.currency ?? receipt.currency,
        readStatus: reading.readStatus,
        readSource: reading.readSource,
        readDetails: { ...previousDetails, ...reading.details } as Prisma.InputJsonValue,
      },
      include: withExpense,
    })
    return { receipt: toReceiptView(saved), found: true }
  } catch (error) {
    if (filed.storagePath !== receipt.storagePath) {
      await moveReceiptObject(receipt.storageBucket, filed.storagePath, receipt.storagePath).catch(() => undefined)
    }
    throw error
  }
}

export async function deleteReceipt(studioId: string, receiptId: string) {
  const receipt = await findReceipt(studioId, receiptId)
  try {
    await deleteReceiptObject(receipt.storageBucket, receipt.storagePath)
  } catch {
    throw new ReceiptError("We couldn't delete the file. Please try again.", 502)
  }
  // A cost made from this receipt stays in Costs; it just loses its link (ON DELETE SET NULL).
  await db.accountingReceipt.delete({ where: { id: receipt.id } })
  return { deleted: true }
}

// --- Add to costs --------------------------------------------------------------------------------

export async function addReceiptToCosts(owner: { studioId: string; userId: string }, receiptId: string, body: unknown) {
  const receipt = await findReceipt(owner.studioId, receiptId)
  if (receipt.expense) return { expenseId: receipt.expense.id, alreadyAdded: true }
  const input = (body ?? {}) as { method?: unknown }
  const method = (typeof input.method === "string" && input.method in PAYMENT_METHOD_LABELS ? input.method : "CARD") as AccountingPaymentMethod
  if (!receipt.receiptDate) throw new ReceiptError("Add the date first")
  if (!receipt.currency) throw new ReceiptError("Pick which business this is for first")
  if (receipt.totalMinor === null || receipt.totalMinor <= 0) throw new ReceiptError("Add the total first")
  if (!receipt.supplier) throw new ReceiptError("Add who it was paid to first")

  try {
    const expense = await db.accountingExpense.create({
      data: {
        studioId: owner.studioId,
        locationId: receipt.locationId,
        receiptId: receipt.id,
        date: receipt.receiptDate,
        supplier: receipt.supplier,
        category: receipt.category,
        method,
        amountMinor: receipt.totalMinor,
        vatMinor: receipt.vatMinor,
        currency: receipt.currency,
        createdById: owner.userId,
      },
      select: { id: true },
    })
    return { expenseId: expense.id, alreadyAdded: false }
  } catch (error) {
    // Two taps at once: the receipt can only be one cost.
    const again = await db.accountingExpense.findFirst({ where: { receiptId: receipt.id, studioId: owner.studioId }, select: { id: true } })
    if (again) return { expenseId: again.id, alreadyAdded: true }
    throw error
  }
}
