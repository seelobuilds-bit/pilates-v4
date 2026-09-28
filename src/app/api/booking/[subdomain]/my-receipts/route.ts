import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { privateJson } from "@/lib/private-api-response"
import {
  RECEIPTABLE_PAYMENT_STATUSES,
  formatReceiptMoney,
  isReceiptablePayment,
  paymentAmountMinor,
  receiptNumberForPayment,
} from "@/lib/payment-receipts/receipt-format"
import { paymentReceiptPath } from "@/lib/payment-receipts/receipt-link"

// The signed-in customer's own receipts, newest first, for the Receipts tab
// in their account.
export async function GET(request: NextRequest, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params
  try {
    const studio = await db.studio.findUnique({ where: { subdomain }, select: { id: true } })
    if (!studio) return privateJson({ error: "Studio not found" }, { status: 404 })
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return privateJson({ error: "Not authenticated" }, { status: 401 })
    }

    const payments = await db.payment.findMany({
      where: { studioId: studio.id, clientId: decoded.clientId, status: { in: [...RECEIPTABLE_PAYMENT_STATUSES] } },
      select: {
        id: true,
        status: true,
        amount: true,
        amountMinor: true,
        currency: true,
        description: true,
        createdAt: true,
        settledAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    })
    const receipts = payments
      .filter((payment) => isReceiptablePayment(payment))
      .map((payment) => ({
        id: payment.id,
        receiptNumber: receiptNumberForPayment(payment.id),
        paidAt: (payment.settledAt || payment.createdAt).toISOString(),
        description: payment.description?.trim() || "Studio payment",
        amountLabel: formatReceiptMoney(paymentAmountMinor(payment), payment.currency),
        refunded: payment.status === "REFUNDED",
        partlyRefunded: payment.status === "PARTIALLY_REFUNDED",
        receiptPath: paymentReceiptPath(payment.id),
      }))
    return privateJson({ receipts })
  } catch (error) {
    console.error("Failed to load receipts:", error)
    return privateJson({ error: "Failed to load receipts" }, { status: 500 })
  }
}
