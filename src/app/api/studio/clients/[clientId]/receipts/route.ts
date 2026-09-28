import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { RECEIPTABLE_PAYMENT_STATUSES, isReceiptablePayment } from "@/lib/payment-receipts/receipt-format"
import { paymentReceiptPath } from "@/lib/payment-receipts/receipt-link"
import { findPaymentReceiptRecords } from "@/lib/payment-receipts/receipt-records"

// Receipt links and "last emailed" details for the payments on a client's
// profile (Bookings & Commerce > Purchases & Payment History).
export async function GET(_request: Request, { params }: { params: Promise<{ clientId: string }> }) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const { clientId } = await params
  const client = await db.client.findFirst({
    where: { id: clientId, studioId: session.user.studioId },
    select: { id: true, email: true },
  })
  if (!client) return NextResponse.json({ error: "Client not found" }, { status: 404 })

  const payments = await db.payment.findMany({
    where: { studioId: session.user.studioId, clientId, status: { in: [...RECEIPTABLE_PAYMENT_STATUSES] } },
    select: { id: true, status: true, amount: true, amountMinor: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  })
  const receiptable = payments.filter((payment) => isReceiptablePayment(payment))
  const { records, tableReady } = await findPaymentReceiptRecords(receiptable.map((payment) => payment.id))
  const receipts: Record<
    string,
    { receiptPath: string; lastSentAt: string | null; lastSentTo: string | null; lastSentBy: string | null; sendCount: number }
  > = {}
  for (const payment of receiptable) {
    const record = records.get(payment.id)
    receipts[payment.id] = {
      receiptPath: paymentReceiptPath(payment.id),
      lastSentAt: record?.lastSentAt?.toISOString() || null,
      lastSentTo: record?.lastSentTo || null,
      lastSentBy: record?.lastSentBy || null,
      sendCount: record?.sendCount || 0,
    }
  }
  return NextResponse.json(
    { receipts, clientHasEmail: Boolean(client.email?.trim()), tableReady },
    { headers: { "Cache-Control": "no-store" } }
  )
}
