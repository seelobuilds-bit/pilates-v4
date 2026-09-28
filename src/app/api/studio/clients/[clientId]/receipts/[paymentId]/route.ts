import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { buildClientNoteAuthor } from "@/lib/client-notes"
import { sendPaymentReceiptEmail } from "@/lib/payment-receipts/receipt-email"

// "Email receipt" on the client profile: sends the payment's receipt to the
// customer's email address with the studio's "Payment received" email.
export async function POST(_request: Request, { params }: { params: Promise<{ clientId: string; paymentId: string }> }) {
  const session = await getSession()
  if (!session?.user?.studioId || !session.user.id || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const { clientId, paymentId } = await params
  const payment = await db.payment.findFirst({
    where: { id: paymentId, clientId, studioId: session.user.studioId },
    select: { id: true },
  })
  if (!payment) return NextResponse.json({ ok: false, message: "Payment not found." }, { status: 404 })

  try {
    const result = await sendPaymentReceiptEmail({
      paymentId,
      studioId: session.user.studioId,
      trigger: "staff",
      sentBy: buildClientNoteAuthor(session).name,
    })
    if (!result.ok) return NextResponse.json(result, { status: result.code === "send_failed" ? 502 : 409 })
    return NextResponse.json({ ...result, message: `Receipt emailed to ${result.sentTo}.` })
  } catch (error) {
    console.error("Receipt email failed", { paymentId, error })
    return NextResponse.json({ ok: false, message: "The receipt email could not be sent. Try again in a minute." }, { status: 500 })
  }
}
