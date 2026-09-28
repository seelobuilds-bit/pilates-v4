import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  AUTO_RECEIPT_EMAIL_FEATURE_KEY,
  AUTO_RECEIPT_MAX_FAILED_ATTEMPTS,
  AUTO_RECEIPT_STALE_CLAIM_MS,
  automaticReceiptCutoff,
  isAutomaticReceiptPayment,
} from "@/lib/payment-receipts/receipt-format"
import { sendPaymentReceiptEmail } from "@/lib/payment-receipts/receipt-email"
import {
  claimAutomaticPaymentReceipt,
  findPaymentReceiptRecords,
  isMissingPaymentReceiptTable,
  reclaimAutomaticPaymentReceipt,
  recordAutomaticPaymentReceiptFailure,
} from "@/lib/payment-receipts/receipt-records"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

// Runs every 5 minutes with the automation worker. For each studio with
// "Email a receipt after every payment" on, it emails the receipt for card and
// wallet payments that succeeded since the switch went on (never further back
// than 48 hours), once each. It looks at payments, not at how they were taken,
// so every payment type is covered: bookings, packs, memberships, renewals,
// payment links, gifts, shop orders and staff charges, on any card account.

function isMissingTable(error: unknown) {
  if (isMissingPaymentReceiptTable(error)) return true
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021"
}

export async function processAutomaticPaymentReceipts(input: { now?: Date; limit?: number } = {}) {
  const now = input.now || new Date()
  const limit = Math.max(1, Math.min(100, input.limit ?? 40))
  const summary = { studios: 0, sent: 0, failed: 0, skipped: 0, pending: null as string | null }

  let switches: Array<{ studioId: string; value: Prisma.JsonValue; updatedAt: Date }>
  try {
    switches = await db.studioFeatureSetting.findMany({
      where: { key: AUTO_RECEIPT_EMAIL_FEATURE_KEY },
      select: { studioId: true, value: true, updatedAt: true },
      orderBy: { studioId: "asc" },
    })
  } catch (error) {
    if (!isMissingTable(error)) throw error
    return { ...summary, pending: "Features & rules table missing" }
  }

  let budget = limit
  for (const setting of switches) {
    if (budget <= 0) break
    if (setting.value !== true || !(await isStudioFeatureOn(setting.studioId, AUTO_RECEIPT_EMAIL_FEATURE_KEY))) continue
    summary.studios += 1
    const cutoff = automaticReceiptCutoff({ switchedOnAt: setting.updatedAt, now })
    // Walk the window oldest first, a page at a time, so receipts already sent
    // never stop newer payments from being reached.
    let lastPaymentId: string | undefined
    for (let page = 0; page < 10 && budget > 0; page += 1) {
      const payments = await db.payment.findMany({
        where: {
          studioId: setting.studioId,
          status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] },
          collectionMethod: { not: "EXTERNAL" },
          amount: { gt: 0 },
          // Some payment lanes record when the money settled; renewals charged
          // in the background may not, so their creation time stands in. The
          // cutoff is never earlier than when the switch was turned on.
          OR: [
            { settledAt: { gte: cutoff, lte: now } },
            { settledAt: null, createdAt: { gte: cutoff, lte: now } },
          ],
        },
        select: { id: true, studioId: true, clientId: true, status: true, amount: true, amountMinor: true, collectionMethod: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 200,
        ...(lastPaymentId ? { cursor: { id: lastPaymentId }, skip: 1 } : {}),
      })
      if (payments.length === 0) break
      lastPaymentId = payments[payments.length - 1].id
      const { records, tableReady } = await findPaymentReceiptRecords(payments.map((payment) => payment.id))
      if (!tableReady) return { ...summary, pending: "PaymentReceipt table missing" }

      for (const payment of payments) {
        if (budget <= 0) break
        if (!isAutomaticReceiptPayment(payment)) continue
        const existing = records.get(payment.id)
        let claimed = false
        if (!existing) {
          claimed = await claimAutomaticPaymentReceipt({
            paymentId: payment.id,
            studioId: payment.studioId,
            clientId: payment.clientId,
          })
        } else if (
          !existing.autoSentAt &&
          existing.sendCount === 0 &&
          existing.failedAttempts < AUTO_RECEIPT_MAX_FAILED_ATTEMPTS &&
          (existing.status === "FAILED" ||
            (existing.status === "SENDING" && now.getTime() - existing.updatedAt.getTime() > AUTO_RECEIPT_STALE_CLAIM_MS))
        ) {
          claimed = await reclaimAutomaticPaymentReceipt({ paymentId: payment.id, expectedUpdatedAt: existing.updatedAt })
        }
        if (!claimed) {
          summary.skipped += 1
          continue
        }
        budget -= 1
        try {
          const result = await sendPaymentReceiptEmail({
            paymentId: payment.id,
            studioId: payment.studioId,
            trigger: "automatic",
            sentBy: "Automatic",
            now,
          })
          if (result.ok) {
            summary.sent += 1
          } else {
            summary.failed += 1
            await recordAutomaticPaymentReceiptFailure({ paymentId: payment.id, error: result.message })
          }
        } catch (error) {
          summary.failed += 1
          await recordAutomaticPaymentReceiptFailure({
            paymentId: payment.id,
            error: error instanceof Error ? error.message : "Receipt email failed",
          }).catch(() => undefined)
        }
      }
      if (payments.length < 200) break
    }
  }
  return summary
}
