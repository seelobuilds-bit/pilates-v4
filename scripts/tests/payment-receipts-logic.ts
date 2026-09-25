import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  AUTO_RECEIPT_EMAIL_FEATURE_KEY,
  automaticReceiptCutoff,
  formatReceiptMoney,
  isAutomaticReceiptPayment,
  isReceiptablePayment,
  receiptNumberForPayment,
  receiptPaymentMethodLabel,
} from "../../src/lib/payment-receipts/receipt-format"
import { createPaymentReceiptToken, readPaymentReceiptToken } from "../../src/lib/payment-receipts/receipt-link"
import { getStudioFeatureDefinition } from "../../src/lib/studio-features/registry"

// 25 Sep 2026 sprint (RRF-026): a receipt for every successful payment, that
// staff can view and resend and customers can find in their account.

process.env.NEXTAUTH_SECRET = "payment-receipts-logic-test-secret"

// Private receipt links: only the server can make one, and a changed link is refused.
const token = createPaymentReceiptToken("cmu9vpwx8002i12dwwatmupwk")
assert.equal(readPaymentReceiptToken(token), "cmu9vpwx8002i12dwwatmupwk")
assert.equal(readPaymentReceiptToken(createPaymentReceiptToken("provider_membership_66cfdfa6811b3305")), "provider_membership_66cfdfa6811b3305")
const [encodedId, signature] = token.split(".")
assert.equal(readPaymentReceiptToken(`${encodedId}.${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`), null)
assert.equal(readPaymentReceiptToken(`${Buffer.from("cmSomeoneElsesPayment00", "utf8").toString("base64url")}.${signature}`), null, "a signature never unlocks another payment")
assert.equal(readPaymentReceiptToken("not-a-token"), null)
assert.throws(() => createPaymentReceiptToken("../../etc"), /not valid/)

// What gets a receipt.
assert.equal(isReceiptablePayment({ status: "SUCCEEDED", amount: 7000, amountMinor: 7000 }), true)
assert.equal(isReceiptablePayment({ status: "PENDING", amount: 7000 }), false)
assert.equal(isReceiptablePayment({ status: "FAILED", amount: 7000 }), false)
assert.equal(isReceiptablePayment({ status: "SUCCEEDED", amount: 0, amountMinor: 0 }), false)
assert.equal(isReceiptablePayment({ status: "REFUNDED", amount: 7000 }), true, "a refunded payment still has its receipt, showing the refund")
assert.equal(isAutomaticReceiptPayment({ status: "SUCCEEDED", amount: 7000, collectionMethod: "ONLINE" }), true)
assert.equal(isAutomaticReceiptPayment({ status: "SUCCEEDED", amount: 7000, collectionMethod: "CARD_ON_FILE" }), true, "renewals get a receipt")
assert.equal(isAutomaticReceiptPayment({ status: "SUCCEEDED", amount: 2100, collectionMethod: "EXTERNAL" }), false, "cash only when staff send it")
assert.equal(isAutomaticReceiptPayment({ status: "REFUNDED", amount: 7000, collectionMethod: "ONLINE" }), false)

// Automatic receipts start when the switch goes on, never more than 48 hours back.
const now = new Date("2026-09-25T12:00:00.000Z")
assert.equal(automaticReceiptCutoff({ switchedOnAt: new Date("2026-09-25T09:00:00.000Z"), now }).toISOString(), "2026-09-25T09:00:00.000Z")
assert.equal(automaticReceiptCutoff({ switchedOnAt: new Date("2026-09-01T09:00:00.000Z"), now }).toISOString(), "2026-09-23T12:00:00.000Z")

// What the receipt says.
assert.equal(receiptNumberForPayment("cmu9vpwx8002i12dwwatmupwk"), "R-WATMUPWK")
assert.equal(receiptNumberForPayment("provider_membership_66cfdfa6811b3305325e9bfbe691bdbb"), "R-E691BDBB")
assert.equal(receiptPaymentMethodLabel({ collectionMethod: "ONLINE" }), "Card, online")
assert.equal(receiptPaymentMethodLabel({ collectionMethod: "CARD_ON_FILE", cardBrand: "visa", cardLast4: "4242" }), "Visa ending 4242, saved card")
assert.equal(receiptPaymentMethodLabel({ collectionMethod: "ONLINE", methodType: "REVOLUT_PAY" }), "Revolut Pay, online")
assert.equal(receiptPaymentMethodLabel({ collectionMethod: "EXTERNAL" }), "Paid in the studio")
assert.equal(formatReceiptMoney(7000, "eur"), "€70.00")
assert.equal(formatReceiptMoney(5500, "gbp"), "£55.00")

// The switch, the database script, and where receipts are wired in.
const receiptSwitch = getStudioFeatureDefinition(AUTO_RECEIPT_EMAIL_FEATURE_KEY)
assert.ok(receiptSwitch && receiptSwitch.default === false && !receiptSwitch.planned, "automatic receipts are built and start off for every studio")
const read = (path: string) => readFileSync(path, "utf8")
const sql = read("prisma/sql/add_payment_receipts.sql")
assert.match(sql, /CREATE TABLE IF NOT EXISTS "PaymentReceipt"/)
assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS "PaymentReceipt_paymentId_key"/, "one automatic receipt per payment")
assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\."PaymentReceipt" FROM anon, authenticated/)
assert.doesNotMatch(sql, /DROP |ALTER TABLE "Payment"/, "additive only")
assert.match(read("scripts/verify-sql-rls-readiness.ts"), /"PaymentReceipt",\n\]/)
assert.match(read("src/app/api/internal/automations/run/route.ts"), /processAutomaticPaymentReceipts/, "the 5-minute worker sends automatic receipts")
assert.match(read("src/app/api/studio/clients/[clientId]/receipts/route.ts"), /session\.user\.role !== "OWNER"/)
assert.match(read("src/app/api/studio/clients/[clientId]/receipts/[paymentId]/route.ts"), /session\.user\.role !== "OWNER"/)
assert.match(read("src/app/api/booking/[subdomain]/my-receipts/route.ts"), /decoded\.studioId !== studio\.id/, "customers only see their own receipts")
assert.match(read("src/app/api/booking/[subdomain]/my-receipts/route.ts"), /clientId: decoded\.clientId/)
const page = read("src/app/receipts/[token]/page.tsx")
assert.match(page, /robots: \{ index: false, follow: false \}/, "receipt pages are never indexed")
assert.match(page, /referrer: "no-referrer"/)

console.log("PASS: receipt links, what gets a receipt, receipt wording, the switch and the database script")
