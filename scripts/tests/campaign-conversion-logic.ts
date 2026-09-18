import assert from "node:assert/strict"
import {
  CAMPAIGN_CONVERSION_WINDOW_DAYS,
  shouldListCampaignConversion,
  summarizeCampaignConversions,
} from "../../src/lib/marketing/campaign-conversions"

const DAY_MS = 24 * 60 * 60 * 1000
const sentAt = new Date("2026-09-01T10:00:00.000Z")
const after = (base: Date, ms: number) => new Date(base.getTime() + ms)

function run() {
  assert.equal(CAMPAIGN_CONVERSION_WINDOW_DAYS, 7)

  // Inside vs outside the window, and a booking made before the send is ignored.
  const basic = summarizeCampaignConversions(
    [
      { campaignId: "c1", clientId: "inside", sentAt },
      { campaignId: "c1", clientId: "outside", sentAt },
      { campaignId: "c1", clientId: "before", sentAt },
      { campaignId: "c1", clientId: "never-booked", sentAt },
    ],
    [
      { clientId: "inside", createdAt: after(sentAt, 3 * DAY_MS) },
      { clientId: "outside", createdAt: after(sentAt, 8 * DAY_MS) },
      { clientId: "before", createdAt: after(sentAt, -60 * 1000) },
      { clientId: "someone-else", createdAt: after(sentAt, DAY_MS) },
    ]
  )
  assert.deepEqual(basic.get("c1"), { recipients: 4, booked: 1, windowDays: 7 })

  // Boundaries: sentAt itself is inclusive, sentAt + 7 days is exclusive.
  const boundary = summarizeCampaignConversions(
    [
      { campaignId: "c1", clientId: "at-send", sentAt },
      { campaignId: "c1", clientId: "just-before-send", sentAt },
      { campaignId: "c1", clientId: "last-instant", sentAt },
      { campaignId: "c1", clientId: "at-window-end", sentAt },
    ],
    [
      { clientId: "at-send", createdAt: new Date(sentAt) },
      { clientId: "just-before-send", createdAt: after(sentAt, -1) },
      { clientId: "last-instant", createdAt: after(sentAt, 7 * DAY_MS - 1) },
      { clientId: "at-window-end", createdAt: after(sentAt, 7 * DAY_MS) },
    ]
  )
  assert.deepEqual(boundary.get("c1"), { recipients: 4, booked: 2, windowDays: 7 })

  // Several bookings by one recipient count once, even when some fall outside the window
  // and the bookings arrive unsorted.
  const repeatBooker = summarizeCampaignConversions(
    [{ campaignId: "c1", clientId: "regular", sentAt }],
    [
      { clientId: "regular", createdAt: after(sentAt, 20 * DAY_MS) },
      { clientId: "regular", createdAt: after(sentAt, 2 * DAY_MS) },
      { clientId: "regular", createdAt: after(sentAt, -5 * DAY_MS) },
      { clientId: "regular", createdAt: after(sentAt, DAY_MS) },
      { clientId: "regular", createdAt: after(sentAt, 6 * DAY_MS) },
    ]
  )
  assert.deepEqual(repeatBooker.get("c1"), { recipients: 1, booked: 1, windowDays: 7 })

  // The same client in two campaigns is judged against each campaign's own send time.
  const laterSentAt = after(sentAt, 30 * DAY_MS)
  const twoCampaigns = summarizeCampaignConversions(
    [
      { campaignId: "early", clientId: "shared", sentAt },
      { campaignId: "late", clientId: "shared", sentAt: laterSentAt },
      { campaignId: "late", clientId: "late-only", sentAt: laterSentAt },
    ],
    [
      { clientId: "shared", createdAt: after(laterSentAt, 2 * DAY_MS) },
      { clientId: "late-only", createdAt: after(sentAt, DAY_MS) },
    ]
  )
  assert.deepEqual(twoCampaigns.get("early"), { recipients: 1, booked: 0, windowDays: 7 })
  assert.deepEqual(twoCampaigns.get("late"), { recipients: 2, booked: 1, windowDays: 7 })

  // Recipients in one campaign can be sent at different moments (a slow send); each gets their own window.
  const staggered = summarizeCampaignConversions(
    [
      { campaignId: "c1", clientId: "first", sentAt },
      { campaignId: "c1", clientId: "last", sentAt: after(sentAt, 2 * DAY_MS) },
    ],
    [
      { clientId: "first", createdAt: after(sentAt, 8 * DAY_MS) },
      { clientId: "last", createdAt: after(sentAt, 8 * DAY_MS) },
    ]
  )
  assert.deepEqual(staggered.get("c1"), { recipients: 2, booked: 1, windowDays: 7 })

  // Deliveries that were never sent are not recipients, even if that client booked.
  const unsent = summarizeCampaignConversions(
    [
      { campaignId: "c1", clientId: "sent", sentAt },
      { campaignId: "c1", clientId: "queued", sentAt: null },
      { campaignId: "all-queued", clientId: "queued", sentAt: null },
    ],
    [
      { clientId: "sent", createdAt: after(sentAt, DAY_MS) },
      { clientId: "queued", createdAt: after(sentAt, DAY_MS) },
    ]
  )
  assert.deepEqual(unsent.get("c1"), { recipients: 1, booked: 1, windowDays: 7 })
  assert.equal(unsent.has("all-queued"), false, "a campaign with nothing sent has no conversion stat")

  // A custom window is honoured and reported back.
  const shortWindow = summarizeCampaignConversions(
    [{ campaignId: "c1", clientId: "inside", sentAt }],
    [{ clientId: "inside", createdAt: after(sentAt, 3 * DAY_MS) }],
    2
  )
  assert.deepEqual(shortWindow.get("c1"), { recipients: 1, booked: 0, windowDays: 2 })

  assert.equal(summarizeCampaignConversions([], []).size, 0)

  // Only sent / sending campaigns with at least one send are looked up for the campaign list.
  assert.equal(shouldListCampaignConversion({ status: "SENT", sentCount: 12 }), true)
  assert.equal(shouldListCampaignConversion({ status: "SENDING", sentCount: 1 }), true)
  assert.equal(shouldListCampaignConversion({ status: "SENDING", sentCount: 0 }), false)
  assert.equal(shouldListCampaignConversion({ status: "SENT", sentCount: 0 }), false)
  assert.equal(shouldListCampaignConversion({ status: "DRAFT", sentCount: 0 }), false)
  assert.equal(shouldListCampaignConversion({ status: "CANCELLED", sentCount: 5 }), false)

  console.log("Campaign conversion logic passed")
}

run()
