import { db } from "@/lib/db"
import { sendSystemTemplateEmail } from "@/lib/email"
import { loadPaymentReceiptView } from "@/lib/payment-receipts/receipt-data"
import { paymentReceiptUrl } from "@/lib/payment-receipts/receipt-link"
import { findPaymentReceiptRecords, recordPaymentReceiptSent } from "@/lib/payment-receipts/receipt-records"

// Emails a payment's receipt with the studio's own "Payment received" email
// (Settings > Emails), which carries the amount, the date, what it was for and
// a "View receipt" link to the full receipt page.

export type SendPaymentReceiptResult =
  | { ok: true; sentTo: string; recorded: boolean }
  | { ok: false; code: "not_found" | "not_receiptable" | "no_email" | "email_off" | "send_failed"; message: string }

export async function sendPaymentReceiptEmail(input: {
  paymentId: string
  studioId: string
  trigger: "automatic" | "staff"
  sentBy: string
  now?: Date
}): Promise<SendPaymentReceiptResult> {
  const now = input.now || new Date()
  const payment = await db.payment.findFirst({
    where: { id: input.paymentId, studioId: input.studioId },
    select: { id: true, studioId: true, clientId: true, client: { select: { email: true, firstName: true, lastName: true } } },
  })
  if (!payment) return { ok: false, code: "not_found", message: "Payment not found." }
  const view = await loadPaymentReceiptView(payment.id)
  if (!view) {
    return { ok: false, code: "not_receiptable", message: "This payment didn't go through, so it has no receipt." }
  }
  const to = payment.client.email?.trim()
  if (!to) return { ok: false, code: "no_email", message: "This customer has no email address, so the receipt can't be emailed." }

  let idempotencyKey = `payment-receipt:${payment.id}:automatic`
  if (input.trigger === "staff") {
    // Each deliberate resend is a new email; a double click is not.
    const { records } = await findPaymentReceiptRecords([payment.id])
    const sendCount = records.get(payment.id)?.sendCount ?? 0
    idempotencyKey = `payment-receipt:${payment.id}:resend:${sendCount + 1}:${Math.floor(now.getTime() / 60_000)}`
  }

  const result = await sendSystemTemplateEmail({
    studioId: payment.studioId,
    templateType: "PAYMENT_SUCCESS",
    to,
    variables: {
      firstName: payment.client.firstName,
      lastName: payment.client.lastName,
      amount: view.amountLabel,
      date: view.paidAtLabel,
      description: [view.description, ...view.details.slice(0, 3)].join(" · "),
      receiptUrl: paymentReceiptUrl(payment.id),
    },
    idempotencyKey,
    requiredVariables: ["amount"],
  })
  if (!result.success) {
    const emailOff = result.error === "Template not found or disabled" || result.error === "Template cannot describe this event"
    return {
      ok: false,
      code: emailOff ? "email_off" : "send_failed",
      message: emailOff
        ? "The studio's \"Payment received\" email is switched off or has no amount in it (Settings > Emails), so no receipt was sent."
        : "The receipt email could not be sent. Try again in a minute.",
    }
  }
  const recorded = await recordPaymentReceiptSent({
    paymentId: payment.id,
    studioId: payment.studioId,
    clientId: payment.clientId,
    automatic: input.trigger === "automatic",
    sentTo: to,
    sentBy: input.sentBy,
    messageId: result.messageId || null,
    now,
  })
  return { ok: true, sentTo: to, recorded }
}
