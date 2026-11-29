import assert from "node:assert/strict"
import {
  describeCancellationReason,
  describeCancellationType,
  describeCreditNotRestored,
  describeHours,
  describeLedgerReason,
  describeStatus,
  formatFriendlyDate,
  formatFriendlyDateTime,
  formatMoneyPlain,
  friendlyErrorMessage,
  humanizeCode,
  isTechnicalErrorText,
  parseAuditText,
  shortLinkLabel,
  stripTrackingParams,
} from "../../src/lib/plain-words"

const noCodes = (text: string | null, label: string) => {
  assert.ok(text, `${label}: has words`)
  assert.doesNotMatch(text!, /[a-z]+[A-Z][a-zA-Z]*=|=|_|\bNO_REFUND\b|\bFREE\)|\(LATE\)/, `${label}: no codes left in "${text}"`)
}

// --- building blocks -------------------------------------------------------
assert.equal(formatMoneyPlain(12, "eur"), "€12.00")
assert.equal(formatMoneyPlain(5.5, "GBP"), "£5.50")
assert.equal(formatMoneyPlain(3, "chf"), "CHF 3.00")
assert.equal(formatMoneyPlain(3, null), "3.00")
assert.equal(describeHours(22.2), "22 hours")
assert.equal(describeHours(1.4), "1 hour")
assert.equal(describeHours(0.5), "30 minutes")
assert.equal(describeHours(96), "4 days")
assert.equal(humanizeCode("PAST_DUE"), "Past due")
assert.equal(humanizeCode("membership_future_booking"), "Membership future booking")
assert.equal(humanizeCode("refundStatus"), "Refund status")
assert.equal(humanizeCode(""), "")

const parsed = parseAuditText("Client cancelled via mobile (FREE); hoursUntilClass=22.2; nonRefundableWindowHours=12")
assert.equal(parsed.lead, "Client cancelled via mobile (FREE)")
assert.equal(parsed.fields.hoursUntilClass, "22.2")
assert.equal(parsed.fields.nonRefundableWindowHours, "12")

// --- cancellations by the member ------------------------------------------
// Charlie's example from the 29 Nov call.
const appFree = describeCancellationReason(
  "Client cancelled via mobile (FREE); hoursUntilClass=22.2; nonRefundableWindowHours=12; refundStatus=CREDIT_RESTORED; refundAmount=0.00; creditBooking=true"
)
assert.equal(appFree, "Cancelled by the member in the app, 22 hours before the class. In time, so the class credit was given back.")
noCodes(appFree, "app free")

const appLate = describeCancellationReason(
  "Client cancelled via mobile (NO_REFUND); hoursUntilClass=3.4; nonRefundableWindowHours=12; refundStatus=CREDIT_FORFEITED; refundAmount=0.00; creditBooking=true"
)
assert.equal(appLate, "Cancelled by the member in the app, 3 hours before the class. Too late to get the credit back (inside the 12-hour cut-off).")
noCodes(appLate, "app no refund")

const webLatePaid = describeCancellationReason(
  "Client cancelled (NO_REFUND); hoursUntilClass=1; nonRefundableWindowHours=15; refundStatus=NONE; refundAmount=0.00"
)
assert.equal(webLatePaid, "Cancelled by the member online, 1 hour before the class. Too late for a refund (inside the 15-hour cut-off).")

const webFreeNothingPaid = describeCancellationReason(
  "Client cancelled (FREE); hoursUntilClass=48; nonRefundableWindowHours=12; refundStatus=NONE; refundAmount=0.00"
)
assert.equal(webFreeNothingPaid, "Cancelled by the member online, 48 hours before the class. In time. Nothing had been paid, so there was nothing to give back.")

const webFreeRefunded = describeCancellationReason(
  "Client cancelled (FREE); hoursUntilClass=30; nonRefundableWindowHours=12; refundStatus=PROCESSED; refundAmount=18.00; refundReference=re_123",
  { currency: "eur" }
)
assert.equal(webFreeRefunded, "Cancelled by the member online, 30 hours before the class. €18.00 refunded to the card.")

assert.match(
  describeCancellationReason("Client cancelled (FREE); hoursUntilClass=30; refundStatus=PENDING; refundAmount=18.00")!,
  /refund to the card is on its way/
)
assert.match(
  describeCancellationReason("Client cancelled (FREE); hoursUntilClass=30; refundStatus=ALREADY_REFUNDED")!,
  /already been refunded/
)
assert.match(
  describeCancellationReason("Client cancelled (LATE); hoursUntilClass=5; nonRefundableWindowHours=12")!,
  /Late cancellation \(inside the 12-hour cut-off\)/
)
assert.match(
  describeCancellationReason("Client cancelled via mobile (FREE); hoursUntilClass=-0.2; membershipFutureReservation=true")!,
  /after the class had started\. It was a place held for the next membership period/
)
assert.match(
  describeCancellationReason("Client cancelled (FREE); hoursUntilClass=20; untrackedImportedCreditBooking=true")!,
  /class credit was given back/
)
assert.equal(
  describeCancellationReason("Client cancelled via mobile (FREE); hoursUntilClass=22.2; creditBooking=true", { audience: "member" }),
  "You cancelled in the app, 22 hours before the class. In time, so the class credit was given back."
)
const providerRefund = describeCancellationReason(
  "Client cancellation finalized after the payment provider confirmed the refund; paymentRefundAttemptId=abc; refundProvider=STRIPE; providerRefundId=re_1; paymentId=p1; operationKey=k; reason=requested_by_customer; amountMinor=1500; currency=EUR"
)
assert.equal(providerRefund, "Cancelled by the member. €15.00 refunded to the card.")

// --- staff and studio -------------------------------------------------------
assert.equal(
  describeCancellationReason("Staff removed client from class; source=studio_schedule; actorUserId=u1; creditRestored=true"),
  "Removed from the class by the studio. The class credit was given back."
)
assert.equal(
  describeCancellationReason("Staff removed client from class; source=teacher_schedule; actorUserId=u1; creditRestored=false; creditNotRestoredReason=GRANT_EXPIRED"),
  "Removed from the class by a teacher. The credit wasn't given back because the pack or membership it came from has already run out."
)
assert.equal(
  describeCancellationReason("Staff removed client from class; source=studio_schedule; actorUserId=u1; creditRestored=true; expiredCreditReplaced=true"),
  "Removed from the class by the studio. The original credit had run out, so a new credit was given that lasts 30 days."
)
assert.equal(
  describeCancellationReason("Staff removed client from class; source=studio_schedule; actorUserId=u1; paymentNotAutomaticallyRefunded=true"),
  "Removed from the class by the studio. The card payment wasn't refunded automatically: refund it from the payment if needed."
)
assert.match(
  describeCancellationReason("Staff removed client from class; source=studio_schedule; actorUserId=u1; membershipFutureReservationReleased=true")!,
  /held for the next membership period/
)
assert.match(
  describeCancellationReason("Staff removed client from class; source=studio_schedule; actorUserId=u1; creditRestored=false")!,
  /wasn't given back\.$/
)
assert.equal(
  describeCancellationReason("Class cancelled by studio; actorUserId=u1; reason=Teacher is unwell"),
  "The studio cancelled this class. Reason given: Teacher is unwell"
)
assert.equal(describeCancellationReason("Class cancelled by studio; actorUserId=u1"), "The studio cancelled this class.")

// --- automatic / payment reasons (every fixed sentence the code writes) ----
const fixedReasons = [
  "Card on file payment was not completed",
  "Card on file payment failed",
  "Staff card-on-file payment failed",
  "Class cancelled while the card payment was being taken",
  "Membership renewal did not complete; future membership booking released. card_declined",
  "Membership payment was fully refunded; unpaid future membership booking released.",
  "Saved-card payment completed after a refund rollback was already claimed",
  "Saved-card payment cannot confirm because a refund is committed",
  "Saved-card payment completed after the booking was stopped",
  "Saved-card charge succeeded but booking finalization failed",
  "Saved-card payment completed but its reservation could not be confirmed",
  "Saved-card reservation stopped because its payment has a refund",
  "Payment confirmation stopped because its refund rollback is committed",
  "Payment confirmation stopped because a refund is committed",
  "Checkout booking stopped because its payment is refunded",
  "Checkout booking stopped because a refund is committed",
  "Checkout completed after its pending booking was stopped",
  "PaymentIntent booking stopped because its payment is refunded",
  "PaymentIntent booking stopped because a refund is committed",
  "PaymentIntent completed after its pending booking was stopped",
]
for (const reason of fixedReasons) {
  const words = describeCancellationReason(reason)
  noCodes(words, reason)
  assert.doesNotMatch(words!, /PaymentIntent|finalization|rollback|committed|reservation/i, `${reason} -> plain`)
}

// Unknown text: sentences survive, key=value and CODES do not.
assert.equal(describeCancellationReason("Moved to another class; actorUserId=u1"), "Moved to another class.")
assert.equal(describeCancellationReason("Stopped (PAYMENT_FAILED)"), "Stopped (payment failed).")
assert.equal(describeCancellationReason(""), null)
assert.equal(describeCancellationReason(null), null)
assert.equal(describeCancellationReason("refundStatus=NONE"), null)

// --- credit not given back -------------------------------------------------
for (const code of ["GRANT_EXPIRED", "GRANT_LINEAGE_UNPROVABLE", "LEGACY_SCOPE_UNPROVABLE", "PAYMENT_NOT_ELIGIBLE", "GRANT_REFUNDED_OR_VOID", "GRANT_REFUNDED", "PAYMENT_REFUNDED"]) {
  const words = describeCreditNotRestored(code)
  assert.doesNotMatch(words, /_/, code)
}
assert.equal(describeCreditNotRestored(null), "the reason wasn't recorded")
assert.equal(describeCreditNotRestored("SOMETHING_NEW"), "something new")

// --- statuses --------------------------------------------------------------
assert.equal(describeStatus("booking", "NO_SHOW"), "Didn't show up")
assert.equal(describeStatus("booking", "COMPLETED"), "Attended")
assert.equal(describeStatus("membership", "PAST_DUE"), "Payment overdue")
assert.equal(describeStatus("membership", "canceled"), "Ended")
assert.equal(describeStatus("payment", "REQUIRES_PAYMENT_METHOD"), "Needs a card")
assert.equal(describeStatus("refund", "CREDIT_FORFEITED"), "Credit kept (late cancellation)")
assert.equal(describeStatus("refund", "REFUND_FAILED"), "Refund didn't go through")
assert.equal(describeStatus("waitlist", "NOTIFIED"), "Spot offered")
assert.equal(describeStatus("message", "BOUNCED"), "Bounced (address not working)")
assert.equal(describeStatus("payment", "SOME_NEW_STATE"), "Some new state")
assert.equal(describeStatus("payment", null), "")
for (const kind of ["booking", "payment", "refund", "membership", "waitlist", "message"] as const) {
  for (const code of ["PENDING", "CANCELLED", "FAILED", "ACTIVE", "EXPIRED"]) {
    assert.doesNotMatch(describeStatus(kind, code), /_/, `${kind} ${code}`)
  }
}

// --- credit history reasons -----------------------------------------------
const ledgerCodes = [
  "booking", "pack_booking", "pack_purchase", "pack_auto_renew", "membership_initial_grant", "membership_renewal",
  "membership_future_booking", "membership_future_booking_settled", "membership_future_booking_voided",
  "booking_credit_debit_reversal", "studio_class_cancellation_restore", "direct_payment_cancellation_credit",
  "expired_credit_cancellation_replacement", "credit_expiry", "gift_credit_claim", "manual_adjustment", "manual",
  "class_subscription_invoice_fallback", "client_cancellation_restore", "a_new_reason",
]
for (const code of ledgerCodes) {
  const words = describeLedgerReason(code)
  assert.ok(words, code)
  assert.doesNotMatch(words, /_/, code)
}
assert.equal(describeLedgerReason("booking_credit_debit_reversal"), "Credit given back (booking cancelled)")
assert.equal(describeLedgerReason("client_cancellation_restore"), "Credit given back (booking cancelled)")

// --- errors ----------------------------------------------------------------
assert.equal(friendlyErrorMessage("REFUND_FAILED"), "The refund didn't go through. Nothing was cancelled. Please try again, or refund it from the payment.")
assert.equal(friendlyErrorMessage(new Error("Failed to fetch")), "We couldn't reach the server. Check your internet connection and try again.")
assert.equal(friendlyErrorMessage("Unauthorized"), "Please sign in again, then try once more.")
assert.equal(friendlyErrorMessage("Internal server error"), "Something went wrong on our side. Please try again in a moment.")
assert.equal(friendlyErrorMessage({ error: "Unexpected token < in JSON at position 0" }), "Something went wrong on our side. Please try again in a moment.")
assert.equal(friendlyErrorMessage("SOME_UNKNOWN_CODE", "Couldn't save."), "Couldn't save.")
assert.equal(friendlyErrorMessage("HTTP 500", "Couldn't save."), "Couldn't save.")
assert.equal(friendlyErrorMessage("This class is full. Join the waiting list instead."), "This class is full. Join the waiting list instead.")
assert.equal(friendlyErrorMessage(null), "Something went wrong. Please try again.")
assert.equal(friendlyErrorMessage({ message: "Please choose a date." }), "Please choose a date.")
assert.equal(friendlyErrorMessage(new Error("signal is aborted without reason")), "This took too long to load. Please try again.")
assert.equal(friendlyErrorMessage(new Error("Failed to load reports (504)")), "Something went wrong on our side. Please try again in a moment.")
assert.equal(isTechnicalErrorText("CLASS_FULL"), true)
assert.equal(isTechnicalErrorText("That class is full."), false)

// --- dates -----------------------------------------------------------------
const evening = new Date("2026-12-02T18:30:00Z")
assert.equal(formatFriendlyDateTime(evening, "Europe/Dublin"), "Wed 2 Dec, 6:30pm")
assert.equal(formatFriendlyDateTime("2026-07-02T08:05:00Z", "Europe/Dublin"), "Thu 2 Jul, 9:05am")
assert.equal(formatFriendlyDateTime(null, "Europe/Dublin"), "")
assert.equal(formatFriendlyDateTime("not a date", "Europe/Dublin"), "")
assert.equal(formatFriendlyDate(evening, "Europe/London"), "Wednesday 2 December")
{
  const { formatShortDate } = require("../../src/lib/plain-words") as typeof import("../../src/lib/plain-words")
  assert.equal(formatShortDate("2026-11-13T10:00:00Z", "Europe/Dublin"), "13 Nov 2026")
  assert.equal(formatShortDate(null), "")
}

// --- links -----------------------------------------------------------------
assert.equal(
  stripTrackingParams("https://thecurrent.app/reformed/book?class=abc&utm_source=email&utm_medium=x&fbclid=1"),
  "https://thecurrent.app/reformed/book?class=abc"
)
assert.equal(stripTrackingParams("https://thecurrent.app/reformed?token=keep"), "https://thecurrent.app/reformed?token=keep")
assert.equal(stripTrackingParams("not a url"), "not a url")
assert.equal(shortLinkLabel("https://www.thecurrent.app/reformed/account?x=1"), "thecurrent.app/reformed/account")
assert.equal(shortLinkLabel("https://thecurrent.app/"), "thecurrent.app")
assert.ok(shortLinkLabel("https://thecurrent.app/" + "a".repeat(80)).endsWith("…"))

assert.equal(describeCancellationType("FREE"), "Cancelled in time")
assert.equal(describeCancellationType("LATE"), "Late cancellation")
assert.equal(describeCancellationType("NO_REFUND"), "Cancelled too late for a refund")


// --- more dates and email links ------------------------------------------
{
  const { formatFriendlyTime, formatFriendlyDateWithYear, linkifyEmailHtml } = require("../../src/lib/plain-words") as typeof import("../../src/lib/plain-words")
  assert.equal(formatFriendlyTime(new Date("2026-12-02T18:30:00Z"), "Europe/Dublin"), "6:30pm")
  assert.equal(formatFriendlyTime(new Date("2026-07-02T08:05:00Z"), "Europe/London"), "9:05am")
  assert.equal(formatFriendlyDateWithYear(new Date("2026-11-30T12:00:00Z"), "Europe/Dublin"), "Monday 30 November 2026")

  const book = "https://www.thecurrent.app/reformed/book?promo=SAVE10&utm_source=x"
  const html = `<p>Hi Sarah, book here: ${book.replace(/&/g, "&amp;")}. See you!</p><p><a href="${book}">${book}</a></p><style>a{}</style>`
  const out = linkifyEmailHtml(html, { [book]: "Book with your offer" }, "#123456")
  assert.match(out, /book here: <a href="https:\/\/www\.thecurrent\.app\/reformed\/book\?promo=SAVE10&amp;utm_source=x" style="color:#123456;">Book with your offer<\/a>\. See you!/)
  assert.equal((out.match(/<a /g) || []).length, 2, "an address already in a link is not linked twice")
  assert.equal(linkifyEmailHtml("<p>No links here</p>"), "<p>No links here</p>")
  assert.match(linkifyEmailHtml("<p>Go to https://thecurrent.app/forms/abc-123</p>"), />thecurrent\.app\/forms\/abc-123<\/a><\/p>$/)
  assert.equal(linkifyEmailHtml('<img src="https://x.test/a.png">'), '<img src="https://x.test/a.png">')
}

// --- automation messages: short link text in emails, shorter links in texts
{
  const { renderAutomationMessage } = require("../../src/lib/marketing/automation-message") as typeof import("../../src/lib/marketing/automation-message")
  const vars = { firstName: "Sarah", bookingLink: "https://www.thecurrent.app/reformed/book", formLink: "https://www.thecurrent.app/forms/abc", formTitle: "Health form" }
  const email = renderAutomationMessage({ channel: "EMAIL", subject: "Hi", body: "Book: {bookingLink}", htmlBody: "<p>Hi {firstName}, book here: {bookingLink}</p>", vars, optOutUrl: null })
  assert.match(email.htmlBody!, /book here: <a href="https:\/\/www\.thecurrent\.app\/reformed\/book">Book a class<\/a>/)
  assert.match(email.htmlBody!, /<a href="https:\/\/www\.thecurrent\.app\/forms\/abc">Complete Health form<\/a>/)
  assert.doesNotMatch(email.htmlBody!, />https:\/\//, "no address shown as text")
  const plainOnly = renderAutomationMessage({ channel: "EMAIL", subject: "Hi", body: "Hi {firstName}", htmlBody: null, vars, optOutUrl: null })
  assert.equal((plainOnly.htmlBody!.match(/forms\/abc/g) || []).length, 1, "the form address is not printed as text and again as a link")
  const text = renderAutomationMessage({ channel: "SMS", subject: null, body: "Book: {bookingLink}", htmlBody: null, vars, optOutUrl: null, smsFooter: "Reply STOP to opt out" })
  assert.match(text.body, /^Book: www\.thecurrent\.app\/reformed\/book\n\nComplete Health form: www\.thecurrent\.app\/forms\/abc/)
}

// --- grouping for reports --------------------------------------------------
{
  const { cancellationReasonGroup, describeStaffRole } = require("../../src/lib/plain-words") as typeof import("../../src/lib/plain-words")
  assert.equal(cancellationReasonGroup("Client cancelled via mobile (FREE); hoursUntilClass=22.2"), "Member cancelled in time")
  assert.equal(cancellationReasonGroup("Client cancelled (NO_REFUND); hoursUntilClass=2"), "Member cancelled too late")
  assert.equal(cancellationReasonGroup("Client cancelled (LATE); hoursUntilClass=2"), "Member cancelled too late")
  assert.equal(cancellationReasonGroup("Client cancellation finalized after the payment provider confirmed the refund; amountMinor=100"), "Member cancelled and was refunded")
  assert.equal(cancellationReasonGroup("Staff removed client from class; source=teacher_schedule"), "Removed by the studio or a teacher")
  assert.equal(cancellationReasonGroup("Class cancelled by studio; reason=Snow"), "Studio cancelled the class")
  assert.equal(cancellationReasonGroup("Membership renewal did not complete; future membership booking released. x"), "Membership payment problem")
  assert.equal(cancellationReasonGroup("Card on file payment failed"), "Payment didn't go through")
  assert.equal(cancellationReasonGroup("Sick"), "Sick")
  assert.equal(cancellationReasonGroup(null), "No reason recorded")
  assert.equal(describeStaffRole("HQ_ADMIN"), "a Current team admin")
  assert.equal(describeStaffRole("OWNER"), "a studio owner")
  assert.equal(describeStaffRole("SALES_AGENT"), "a Current sales team member")
  assert.equal(describeStaffRole("TEACHER"), "a teacher")
  assert.equal(describeStaffRole("ASSISTANT_MANAGER"), "an assistant manager")
}

console.log("plain-words logic ok")
