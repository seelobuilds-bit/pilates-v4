import assert from "node:assert/strict"
import {
  CAMPAIGN_CONVERSION_WINDOW_DAYS,
  shouldListCampaignConversion,
  summarizeCampaignConversions,
} from "../../src/lib/marketing/campaign-conversions"

// Who booked from each campaign is decided by the shared rule (see email-attribution-logic.ts);
// this covers how the "X of Y booked" figure is put together from it.
const sentAt = new Date("2026-09-01T10:00:00.000Z")

function run() {
  assert.equal(CAMPAIGN_CONVERSION_WINDOW_DAYS, 7)

  const summary = summarizeCampaignConversions(
    [
      { campaignId: "c1", clientId: "booked", sentAt },
      { campaignId: "c1", clientId: "not-booked", sentAt },
      { campaignId: "c1", clientId: "booked", sentAt },
      { campaignId: "c1", clientId: "queued", sentAt: null },
      { campaignId: "c2", clientId: "booked", sentAt },
      { campaignId: "all-queued", clientId: "queued", sentAt: null },
    ],
    new Map([
      ["c1", new Set(["booked", "queued", "someone-else"])],
      ["c2", new Set<string>()],
    ])
  )
  assert.deepEqual(summary.get("c1"), { recipients: 2, booked: 1, windowDays: 7 }, "only sent-to recipients count, once each")
  assert.deepEqual(summary.get("c2"), { recipients: 1, booked: 0, windowDays: 7 }, "judged per campaign")
  assert.equal(summary.has("all-queued"), false, "a campaign with nothing sent has no conversion stat")
  assert.deepEqual(
    summarizeCampaignConversions([{ campaignId: "c3", clientId: "a", sentAt }], new Map()).get("c3"),
    { recipients: 1, booked: 0, windowDays: 7 }
  )
  assert.equal(summarizeCampaignConversions([], new Map()).size, 0)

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
