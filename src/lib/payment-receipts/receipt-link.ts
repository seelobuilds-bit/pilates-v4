import { createHmac, timingSafeEqual } from "node:crypto"

// A receipt opens from a private link (like a card provider's own receipt
// link), so it works straight from the email without logging in. The link
// carries the payment id and a signature only the server can make; it reveals
// nothing without the signature and cannot be guessed for another payment.

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,200}\.[A-Za-z0-9_-]{32}$/
const PAYMENT_ID_PATTERN = /^[A-Za-z0-9_-]{8,120}$/

function receiptLinkSecret() {
  const secret = process.env.RECEIPT_LINK_SECRET || process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error("Receipt links need NEXTAUTH_SECRET (or RECEIPT_LINK_SECRET)")
  return secret
}

function signature(paymentId: string) {
  return createHmac("sha256", receiptLinkSecret()).update(`payment-receipt:v1:${paymentId}`).digest("base64url").slice(0, 32)
}

export function createPaymentReceiptToken(paymentId: string) {
  if (!PAYMENT_ID_PATTERN.test(paymentId)) throw new Error("Payment id is not valid for a receipt link")
  return `${Buffer.from(paymentId, "utf8").toString("base64url")}.${signature(paymentId)}`
}

/** The payment id inside a valid receipt token, or null for anything else. */
export function readPaymentReceiptToken(token: string): string | null {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null
  const [encodedId, given] = token.split(".")
  let paymentId: string
  try {
    paymentId = Buffer.from(encodedId, "base64url").toString("utf8")
  } catch {
    return null
  }
  if (!PAYMENT_ID_PATTERN.test(paymentId)) return null
  const expected = Buffer.from(signature(paymentId))
  const actual = Buffer.from(given)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
  return paymentId
}

export function paymentReceiptPath(paymentId: string) {
  return `/receipts/${createPaymentReceiptToken(paymentId)}`
}

/** Full link for emails; pages inside the app use the path. */
export function paymentReceiptUrl(paymentId: string) {
  const base = (process.env.NEXTAUTH_URL || "https://thecurrent.app").replace(/\/$/, "")
  return `${base}${paymentReceiptPath(paymentId)}`
}
