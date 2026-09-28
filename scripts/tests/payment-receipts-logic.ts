import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  AUTO_RECEIPT_EMAIL_FEATURE_KEY,
  automaticReceiptCutoff,
  formatReceiptMoney,
  isAutomaticReceiptPayment,
  isReceiptablePayment,
  legacyRefundMinor,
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
assert.match(receiptNumberForPayment("cmu9vpwx8002i12dwwatmupwk"), /^R-[0-9A-F]{8}$/)
assert.equal(receiptNumberForPayment("cmu9vpwx8002i12dwwatmupwk"), receiptNumberForPayment("cmu9vpwx8002i12dwwatmupwk"), "stable")
const attemptNumbers = ["renewal_plan_1_attempt_1", "renewal_plan_1_attempt_2", "renewal_plan_1_attempt_3"].map(receiptNumberForPayment)
assert.equal(new Set(attemptNumbers).size, 3, "ids that end the same never share a receipt number")

// Older refunds recorded only on the payment: whole units for CURRENT, cents for LegitFit imports, never more than paid.
assert.equal(legacyRefundMinor({ refundedAmount: 15, currency: "eur", amountMinor: 7000 }), 1500)
assert.equal(legacyRefundMinor({ refundedAmount: 1500, currency: "eur", amountMinor: 1500, description: "LegitFit Purchase: Single Class (Donegal Town)" }), 1500)
assert.equal(legacyRefundMinor({ refundedAmount: 1500, currency: "eur", amountMinor: 1500 }), 1500, "a whole-unit reading above the amount paid must be cents")
assert.equal(legacyRefundMinor({ refundedAmount: 900, currency: "eur", amountMinor: 700, description: "LegitFit x" }), 700, "capped at the amount paid")
assert.equal(legacyRefundMinor({ refundedAmount: null, currency: "eur", amountMinor: 700 }), 0)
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
const readiness = read("scripts/verify-sql-rls-readiness.ts")
const flaggedTables = readiness.slice(readiness.indexOf("const flaggedGrantTables = ["), readiness.indexOf("]", readiness.indexOf("const flaggedGrantTables = [")))
assert.match(flaggedTables, /"PaymentReceipt",/, "the receipts table is checked for public grants (anywhere in the list)")
assert.match(readiness, /sqlFile: "prisma\/sql\/add_payment_receipts\.sql"/)
assert.match(read("src/app/api/internal/automations/run/route.ts"), /processAutomaticPaymentReceipts/, "the 5-minute worker sends automatic receipts")
assert.match(read("src/app/api/studio/clients/[clientId]/receipts/route.ts"), /session\.user\.role !== "OWNER"/)
assert.match(read("src/app/api/studio/clients/[clientId]/receipts/[paymentId]/route.ts"), /session\.user\.role !== "OWNER"/)
assert.match(read("src/app/api/booking/[subdomain]/my-receipts/route.ts"), /decoded\.studioId !== studio\.id/, "customers only see their own receipts")
assert.match(read("src/app/api/booking/[subdomain]/my-receipts/route.ts"), /clientId: decoded\.clientId/)
const page = read("src/app/receipts/[token]/page.tsx")
assert.match(page, /robots: \{ index: false, follow: false \}/, "receipt pages are never indexed")
assert.match(page, /referrer: "no-referrer"/)
const receiptData = read("src/lib/payment-receipts/receipt-data.ts")
assert.match(receiptData, /link\.action !== "COLLECT_HISTORIC_ONLY"/, "a balance-only payment link shows no membership period")
assert.match(receiptData, /payment\.status === "REFUNDED" \? amountMinor/, "a refunded payment with no recorded amount is shown as refunded in full")
const automatic = read("src/lib/payment-receipts/automatic-receipts.ts")
assert.match(automatic, /automaticReceiptCutoff\(\{ switchedOnAt: setting\.updatedAt, now \}\)/, "automatic receipts never reach back before the switch went on")
assert.match(automatic, /cursor: \{ id: lastPaymentId \}/, "receipts already sent never stop newer payments being reached")

console.log("PASS: receipt links, what gets a receipt, receipt wording, the switch and the database script")
