import assert from "node:assert/strict"
import { buildCampaignRows, buildMarketingInsights, peopleBookedFrom } from "../../src/lib/reporting/marketing"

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

const booked = (bookingIds: string[], clientIds: string[]) => ({ bookingIds: new Set(bookingIds), clientIds: new Set(clientIds) })
const bookedFromEmails = new Map([
  ["campaign:c2", booked(["b1", "b2", "b3"], ["a", "b"])],
  ["campaign:c1", booked([], [])],
  ["automation:winback", booked(["b4"], ["a", "c"])],
])

const campaignRows = buildCampaignRows({
  campaignBuckets: new Map([
    ["c2", { sent: 4, opened: 3, clicked: 1 }],
    ["c1", { sent: 4, opened: 2, clicked: 1 }],
    ["missing", { sent: 1, opened: 0, clicked: 0 }],
  ]),
  campaignNameById: new Map([
    ["c1", "Alpha"],
    ["c2", "Bravo"],
  ]),
  bookedFromEmails,
})

assert.equal(campaignRows.length, 3)
assert.equal(campaignRows[0].id, "c1")
assert.equal(campaignRows[1].id, "c2")
assert.equal(campaignRows[2].name, "Campaign")
assert.equal(campaignRows[0].bookings, 0)
assert.equal(campaignRows[1].bookings, 3, "bookings made from the email, not people")
assert.equal(campaignRows[2].bookings, 0, "an email nobody booked from shows 0")

// The cards count people who booked from any email (and from win-back emails), each once.
assert.equal(peopleBookedFrom(bookedFromEmails, ["campaign:c2", "campaign:c1", "automation:winback"]), 3)
assert.equal(peopleBookedFrom(bookedFromEmails, ["automation:winback"]), 2)
assert.equal(peopleBookedFrom(bookedFromEmails, ["automation:none"]), 0)

console.log("Reporting marketing logic passed")
