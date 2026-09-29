import assert from "node:assert/strict"
import {
  EMAIL_ATTRIBUTION_DAYS,
  bookingsFromEmails,
  emailKeyOf,
  extractPromoLinkCodes,
  isOptOutLink,
  realEmailClicks,
  type EmailClick,
} from "../../src/lib/marketing/email-attribution"

// "Booked from this email": used its offer or code, or clicked a link in it and booked within 7 days.
const DAY = 24 * 60 * 60 * 1000
const t0 = new Date("2026-09-21T10:00:00Z").getTime()
const at = (days: number) => new Date(t0 + days * DAY)
const winback = "automation:auto_1"
const offerEmail = "campaign:camp_1"
const click = (emailKey: string, clientId: string, days: number, link = "https://thecurrent.app/reformed/book", messageId = `${emailKey}-${clientId}`): EmailClick => ({
  emailKey,
  clientId,
  messageId,
  link,
  clickedAt: at(days),
})
const booking = (id: string, clientId: string, days: number) => ({ id, clientId, createdAt: at(days) })

assert.equal(EMAIL_ATTRIBUTION_DAYS, 7)
assert.equal(emailKeyOf({ campaignId: "c1" }), "campaign:c1")
assert.equal(emailKeyOf({ automationId: "a1" }), "automation:a1")
assert.equal(emailKeyOf({}), null)

// --- what is a real click -------------------------------------------------------------------------
assert.equal(isOptOutLink("https://thecurrent.app/api/marketing/opt-out"), true)
assert.equal(isOptOutLink("https://example.com/unsubscribe"), true)
assert.equal(isOptOutLink("https://thecurrent.app/reformed/book"), false)
{
  const clicks = [
    // A person: the booking button.
    click(winback, "ava", 1),
    // Opt-out is never a click towards a booking.
    click(winback, "ben", 1, "https://thecurrent.app/api/marketing/opt-out"),
    // A security scanner opens every link in the message within seconds.
    click(winback, "cat", 0.001, "https://thecurrent.app/reformed/book"),
    { ...click(winback, "cat", 0.001, "https://thecurrent.app/api/marketing/opt-out"), clickedAt: new Date(at(0.001).getTime() + 2000) },
    // The same link twice is still a person.
    click(winback, "dan", 1),
    { ...click(winback, "dan", 1), clickedAt: new Date(at(1).getTime() + 1000) },
  ]
  const real = realEmailClicks(clicks)
  assert.deepEqual([...new Set(real.map((entry) => entry.clientId))], ["ava", "dan"])
}

// --- codes in booking links -----------------------------------------------------------------------
assert.deepEqual(extractPromoLinkCodes("Book: https://thecurrent.app/reformed/book?promo=comeback15", null), ["COMEBACK15"])
assert.deepEqual(extractPromoLinkCodes('<a href="https://x/book?location=1&amp;promo=SUMMER20">'), ["SUMMER20"])
assert.deepEqual(extractPromoLinkCodes("No code here", undefined), [])

// --- the rule ----------------------------------------------------------------------------------------
{
  const copies = [
    { emailKey: winback, clientId: "ava", sentAt: at(0) },
    { emailKey: winback, clientId: "ben", sentAt: at(0) },
    { emailKey: winback, clientId: "cat", sentAt: at(0) },
    { emailKey: winback, clientId: "dan", sentAt: at(0) },
    { emailKey: winback, clientId: "eve", sentAt: at(0) },
    { emailKey: offerEmail, clientId: "fay", sentAt: at(0) },
    { emailKey: offerEmail, clientId: "gus", sentAt: at(0) },
  ]
  const result = bookingsFromEmails({
    copies,
    clicks: [
      click(winback, "ava", 1),
      click(winback, "ben", 1),
      click(winback, "cat", 1),
      // Clicked an email they were never sent (forwarded): not theirs.
      click(offerEmail, "ava", 1),
    ],
    offerUses: [
      // Used the email's offer after it arrived: its checkout class and a later credit booking.
      { emailKey: offerEmail, clientId: "fay", createdAt: at(1), paymentId: "p1", bookingIds: ["fay-1", "fay-2"] },
      // Used the offer before the email reached them.
      { emailKey: offerEmail, clientId: "gus", createdAt: at(-1), paymentId: "p2", bookingIds: ["gus-1"] },
    ],
    bookings: [
      booking("ava-in", "ava", 2),
      booking("ava-again", "ava", 3),
      booking("ben-before-click", "ben", 0.5),
      booking("cat-too-late", "cat", 1 + EMAIL_ATTRIBUTION_DAYS),
      // Booked after the email but never clicked it: not from the email.
      booking("dan-no-click", "dan", 2),
    ],
  })
  assert.deepEqual([...(result.get(winback)?.bookingIds || [])].sort(), ["ava-again", "ava-in"])
  assert.deepEqual([...(result.get(winback)?.clientIds || [])], ["ava"])
  assert.deepEqual([...(result.get(offerEmail)?.bookingIds || [])].sort(), ["fay-1", "fay-2"])
  assert.deepEqual([...(result.get(offerEmail)?.clientIds || [])], ["fay"])
}
{
  // Several clicks: each opens its own 7 days; exactly 7 days later is outside.
  const result = bookingsFromEmails({
    copies: [{ emailKey: winback, clientId: "ava", sentAt: at(0) }],
    clicks: [click(winback, "ava", 0), { ...click(winback, "ava", 10), messageId: "second-copy" }],
    offerUses: [],
    bookings: [booking("day-5", "ava", 5), booking("day-7", "ava", 7), booking("day-12", "ava", 12), booking("day-20", "ava", 20)],
  })
  assert.deepEqual([...(result.get(winback)?.bookingIds || [])].sort(), ["day-12", "day-5"])
}
{
  // Nothing clicked or used: the email has no bookings.
  const result = bookingsFromEmails({
    copies: [{ emailKey: winback, clientId: "ava", sentAt: at(0) }],
    clicks: [],
    offerUses: [],
    bookings: [booking("after", "ava", 1)],
  })
  assert.equal(result.has(winback), false)
}

console.log("Email attribution logic passed")
