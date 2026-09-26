import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"

// The PaymentReceipt table (prisma/sql/add_payment_receipts.sql). Until that
// SQL is applied every read comes back empty and writes are skipped, so
// receipts can still be viewed and emailed; only the "last emailed" record and
// the automatic sender wait for the table.

let warnedMissingTable = false

export function isMissingPaymentReceiptTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && (error.meta as { code?: string } | undefined)?.code === "42P01"
}

function warnMissingTable() {
  if (warnedMissingTable) return
  warnedMissingTable = true
  console.warn("PaymentReceipt table is missing; receipt emails are not recorded. Apply prisma/sql/add_payment_receipts.sql.")
}

export type PaymentReceiptRecord = {
  paymentId: string
  status: string
  autoSentAt: Date | null
  lastSentAt: Date | null
  lastSentTo: string | null
  lastSentBy: string | null
  sendCount: number
  failedAttempts: number
  updatedAt: Date
}

const recordSelect = {
  paymentId: true,
  status: true,
  autoSentAt: true,
  lastSentAt: true,
  lastSentTo: true,
  lastSentBy: true,
  sendCount: true,
  failedAttempts: true,
  updatedAt: true,
} satisfies Prisma.PaymentReceiptSelect

export async function findPaymentReceiptRecords(paymentIds: string[]) {
  const records = new Map<string, PaymentReceiptRecord>()
  if (paymentIds.length === 0) return { records, tableReady: true }
  try {
    const rows = await db.paymentReceipt.findMany({ where: { paymentId: { in: paymentIds } }, select: recordSelect })
    for (const row of rows) records.set(row.paymentId, row)
    return { records, tableReady: true }
  } catch (error) {
    if (!isMissingPaymentReceiptTable(error)) throw error
    warnMissingTable()
    return { records, tableReady: false }
  }
}

/**
 * Claims the automatic receipt for one payment. The unique payment id makes the
 * claim atomic, so two overlapping runs can never both email the same receipt.
 */
export async function claimAutomaticPaymentReceipt(input: { paymentId: string; studioId: string; clientId: string }) {
  try {
    await db.paymentReceipt.create({
      data: { paymentId: input.paymentId, studioId: input.studioId, clientId: input.clientId, status: "SENDING" },
    })
    return true
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return false
    if (isMissingPaymentReceiptTable(error)) {
      warnMissingTable()
      return false
    }
    throw error
  }
}

/** Re-claims an automatic receipt that failed, or whose run stopped mid-send. */
export async function reclaimAutomaticPaymentReceipt(input: { paymentId: string; expectedUpdatedAt: Date }) {
  const claimed = await db.paymentReceipt.updateMany({
    where: { paymentId: input.paymentId, autoSentAt: null, updatedAt: input.expectedUpdatedAt },
    data: { status: "SENDING" },
  })
  return claimed.count === 1
}

export async function recordPaymentReceiptSent(input: {
  paymentId: string
  studioId: string
  clientId: string
  automatic: boolean
  sentTo: string
  sentBy: string
  messageId: string | null
  now: Date
}) {
  try {
    await db.paymentReceipt.upsert({
      where: { paymentId: input.paymentId },
      create: {
        paymentId: input.paymentId,
        studioId: input.studioId,
        clientId: input.clientId,
        status: "SENT",
        autoSentAt: input.automatic ? input.now : null,
        lastSentAt: input.now,
        lastSentTo: input.sentTo,
        lastSentBy: input.sentBy,
        lastMessageId: input.messageId,
        sendCount: 1,
      },
      update: {
        status: "SENT",
        ...(input.automatic ? { autoSentAt: input.now } : {}),
        lastSentAt: input.now,
        lastSentTo: input.sentTo,
        lastSentBy: input.sentBy,
        lastMessageId: input.messageId,
        lastError: null,
        sendCount: { increment: 1 },
      },
    })
    return true
  } catch (error) {
    if (!isMissingPaymentReceiptTable(error)) throw error
    warnMissingTable()
    return false
  }
}

export async function recordAutomaticPaymentReceiptFailure(input: { paymentId: string; error: string }) {
  try {
    await db.paymentReceipt.updateMany({
      where: { paymentId: input.paymentId, autoSentAt: null },
      data: { status: "FAILED", lastError: input.error.slice(0, 500), failedAttempts: { increment: 1 } },
    })
  } catch (error) {
    if (!isMissingPaymentReceiptTable(error)) throw error
    warnMissingTable()
  }
}
