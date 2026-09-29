import assert from "node:assert/strict"
import { countCampaignOfferBookings } from "../../src/lib/reporting/campaign-offer-bookings"
import {
  buildCampaignRows,
  buildMarketingInsights,
  countClientsBookedAfterEmail,
  firstSentAtByClient,
} from "../../src/lib/reporting/marketing"

const positiveInsights = buildMarketingInsights({
  emailsSent: 10,
  emailOpenRate: 55.5,
  previousEmailOpenRate: 50,
  bookingsFromEmail: 3,
  noShowRate: 4,
  previousNoShowRate: 6,
})

assert.equal(positiveInsights.length, 3)
assert.equal(positiveInsights[0].type, "positive")
assert.match(positiveInsights[0].message, /55\.5%/)
assert.equal(positiveInsights[1].type, "positive")
assert.equal(positiveInsights[2].type, "positive")

const emptyInsights = buildMarketingInsights({
  emailsSent: 0,
  emailOpenRate: 0,
  previousEmailOpenRate: 0,
  bookingsFromEmail: 0,
  noShowRate: 0,
  previousNoShowRate: 0,
})

assert.equal(emptyInsights.length, 2)
assert.equal(emptyInsights[0].type, "info")

const sentAt = new Date("2026-09-28T12:28:00Z")
const before = new Date("2026-09-20T10:00:00Z")
const after = new Date("2026-09-28T13:00:00Z")

const campaignRows = buildCampaignRows({
  campaignBuckets: new Map([
    ["c2", { sent: 4, opened: 3, clicked: 1, firstSentAtByClientId: new Map([["a", sentAt], ["b", sentAt]]) }],
    ["c1", { sent: 4, opened: 2, clicked: 1, firstSentAtByClientId: new Map([["a", sentAt], ["c", sentAt]]) }],
    ["missing", { sent: 1, opened: 0, clicked: 0, firstSentAtByClientId: new Map([["z", sentAt]]) }],
  ]),
  campaignNameById: new Map([
    ["c1", "Alpha"],
    ["c2", "Bravo"],
  ]),
  offerBookingsByCampaignId: new Map([
    ["c1", 0],
    ["c2", 3],
  ]),
})

assert.equal(campaignRows.length, 3)
assert.equal(campaignRows[0].id, "c1")
assert.equal(campaignRows[1].id, "c2")
assert.equal(campaignRows[2].name, "Campaign")
assert.equal(campaignRows[0].bookings, 0)
assert.equal(campaignRows[1].bookings, 3)
// No offer or code in the email: no bookings figure at all.
assert.equal(campaignRows[2].bookings, null)

const offerBookings = countCampaignOfferBookings({
  links: [
    { campaignId: "offer-email", offerIds: ["offer-1"], promotionId: null },
    { campaignId: "code-email", offerIds: [], promotionId: "promo-1" },
    { campaignId: "plain-email", offerIds: [], promotionId: null },
  ],
  firstSentAtByCampaignId: new Map([
    ["offer-email", new Map([["a", sentAt], ["b", sentAt], ["c", sentAt]])],
    ["code-email", new Map([["a", sentAt]])],
    ["plain-email", new Map([["a", sentAt]])],
  ]),
  redemptions: [
    // Bought the offer after the email: the checkout class and a later credit booking both count.
    { offerId: "offer-1", promotionId: null, clientId: "a", createdAt: after, bookingIds: ["b1", "b2"] },
    // Bought the offer before the email reached them: not the email's doing.
    { offerId: "offer-1", promotionId: null, clientId: "b", createdAt: before, bookingIds: ["b3"] },
    // Used the offer without being sent this email.
    { offerId: "offer-1", promotionId: null, clientId: "outsider", createdAt: after, bookingIds: ["b4"] },
    // A different offer.
    { offerId: "offer-2", promotionId: null, clientId: "c", createdAt: after, bookingIds: ["b5"] },
    // The email's discount code.
    { offerId: null, promotionId: "promo-1", clientId: "a", createdAt: after, bookingIds: ["b6"] },
    { offerId: null, promotionId: "promo-2", clientId: "a", createdAt: after, bookingIds: ["b7"] },
  ],
})

assert.equal(offerBookings.get("offer-email"), 2)
assert.equal(offerBookings.get("code-email"), 1)
assert.equal(offerBookings.has("plain-email"), false)

// "Booked after getting an email" and "Win-backs recovered": only bookings made after the first email count.
const firstEmailAt = firstSentAtByClient([
  { clientId: "a", createdAt: after },
  { clientId: "a", createdAt: sentAt },
  { clientId: "b", createdAt: sentAt },
  { clientId: "c", createdAt: sentAt },
  { clientId: null, createdAt: sentAt },
])
assert.equal(firstEmailAt.get("a")?.getTime(), sentAt.getTime())
assert.equal(firstEmailAt.size, 3)
assert.equal(
  countClientsBookedAfterEmail(firstEmailAt, [
    // Booked before the email and again after it: counts once.
    { clientId: "a", createdAt: before },
    { clientId: "a", createdAt: after },
    { clientId: "a", createdAt: new Date(after.getTime() + 1000) },
    // Only booked before the email: the old count included this person.
    { clientId: "b", createdAt: before },
    // Booked after the email but was never sent one.
    { clientId: "outsider", createdAt: after },
  ]),
  1
)

console.log("Reporting marketing logic passed")
