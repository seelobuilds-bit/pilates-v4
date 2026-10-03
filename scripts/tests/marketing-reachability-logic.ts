import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  canReachMarketingClient,
  marketingReachabilityWhere,
  normalizeMarketingRecipientAddress,
} from "../../src/lib/marketing/reachability"
import { marketingConsentCreateData, marketingConsentUpdateData } from "../../src/lib/marketing/consent"
import { appendMarketingOptOut, buildMarketingOptOutUrl, verifyMarketingOptOutToken } from "../../src/lib/marketing/opt-out"
import {
  CAMPAIGN_AUDIENCE_CACHE_MAX_AGE_MS,
  readCachedCampaignAudiencePreview,
  removeCachedCampaignAudiencePreview,
  writeCachedCampaignAudiencePreview,
  type CampaignAudienceCacheStorage,
} from "../../src/lib/marketing/campaign-audience-cache"

const repoRoot = process.cwd()
process.env.JWT_SECRET ||= "marketing-reachability-test-secret"

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

const audienceCacheValues = new Map<string, string>()
const audienceCacheStorage: CampaignAudienceCacheStorage = {
  getItem: (key) => audienceCacheValues.get(key) ?? null,
  setItem: (key, value) => audienceCacheValues.set(key, value),
  removeItem: (key) => audienceCacheValues.delete(key),
}
const audienceCheckedAt = new Date("2026-07-15T18:00:00.000Z")
const audiencePreview = {
  campaignId: "campaign_1",
  eligibleRecipients: 51,
  excludedRecipients: 9,
  matchedRecipients: 60,
  checkedAt: audienceCheckedAt.toISOString(),
  campaignUpdatedAt: "2026-07-15T17:00:00.000Z",
}
assert.equal(writeCachedCampaignAudiencePreview("studio_1", audiencePreview, audienceCacheStorage), true)
assert.equal(readCachedCampaignAudiencePreview({
  studioId: "studio_1",
  campaignId: audiencePreview.campaignId,
  campaignUpdatedAt: audiencePreview.campaignUpdatedAt,
}, audienceCacheStorage, audienceCheckedAt.getTime())?.eligibleRecipients, 51, "a valid last-known audience should load immediately")
assert.equal(readCachedCampaignAudiencePreview({
  studioId: "studio_2",
  campaignId: audiencePreview.campaignId,
  campaignUpdatedAt: audiencePreview.campaignUpdatedAt,
}, audienceCacheStorage, audienceCheckedAt.getTime()), null, "audience cache entries must remain studio scoped")
assert.equal(readCachedCampaignAudiencePreview({
  studioId: "studio_1",
  campaignId: audiencePreview.campaignId,
  campaignUpdatedAt: "2026-07-15T17:30:00.000Z",
}, audienceCacheStorage, audienceCheckedAt.getTime()), null, "editing a campaign should invalidate its last-known audience")
assert.equal(writeCachedCampaignAudiencePreview("studio_1", audiencePreview, audienceCacheStorage), true)
assert.equal(readCachedCampaignAudiencePreview({
  studioId: "studio_1",
  campaignId: audiencePreview.campaignId,
  campaignUpdatedAt: audiencePreview.campaignUpdatedAt,
}, audienceCacheStorage, audienceCheckedAt.getTime() + CAMPAIGN_AUDIENCE_CACHE_MAX_AGE_MS + 1), null, "expired audience counts should not display as current")
assert.equal(writeCachedCampaignAudiencePreview("studio_1", { ...audiencePreview, eligibleRecipients: -1 }, audienceCacheStorage), false)
assert.equal(writeCachedCampaignAudiencePreview("studio_1", { ...audiencePreview, excludedRecipients: -1 }, audienceCacheStorage), false)
assert.equal(writeCachedCampaignAudiencePreview("studio_1", { ...audiencePreview, matchedRecipients: 61 }, audienceCacheStorage), false)
assert.equal(writeCachedCampaignAudiencePreview("studio_1", audiencePreview, audienceCacheStorage), true)
removeCachedCampaignAudiencePreview("studio_1", audiencePreview.campaignId, audienceCacheStorage)
assert.equal(audienceCacheValues.size, 0, "completed campaigns should remove their cached draft audience")

assert.equal(canReachMarketingClient("EMAIL", { email: "client@example.com", isActive: true, marketingEmailOptIn: true }), true)
assert.equal(canReachMarketingClient("EMAIL", { email: "client@example.com", isActive: true, marketingEmailOptIn: false }), false)
assert.equal(canReachMarketingClient("EMAIL", { email: "not-an-email", isActive: true, marketingEmailOptIn: true }), false)
assert.equal(canReachMarketingClient("EMAIL", { email: "client@example.com", isActive: false, marketingEmailOptIn: true }), false)
assert.equal(canReachMarketingClient("SMS", { phone: "+15551234567", isActive: true, marketingSmsOptIn: true }), true)
assert.equal(canReachMarketingClient("SMS", { phone: "+15551234567", isActive: true, marketingSmsOptIn: false }), false)
assert.equal(canReachMarketingClient("SMS", { phone: "   ", isActive: true, marketingSmsOptIn: true }), false)
assert.equal(canReachMarketingClient("SMS", { phone: "+15551234567", isActive: false, marketingSmsOptIn: true }), false)
assert.deepEqual(marketingReachabilityWhere("EMAIL"), { email: { not: "" }, marketingEmailOptIn: true })
assert.deepEqual(marketingReachabilityWhere("SMS"), { phone: { not: null }, marketingSmsOptIn: true })
assert.equal(normalizeMarketingRecipientAddress("EMAIL", " Client@Example.com "), "client@example.com")
assert.equal(normalizeMarketingRecipientAddress("SMS", "+44 7700 900123", "UK"), "+447700900123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "07700 900123", "UK"), "+447700900123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "0044 7700 900123", "UK"), "+447700900123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "447700900123", "UK"), "+447700900123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "+44 (0) 7700 900123", "UK"), "+447700900123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "087 123 4567", "IE"), "+353871234567")
assert.equal(normalizeMarketingRecipientAddress("SMS", "+353 87 123 4567", "IE"), "+353871234567")
assert.equal(normalizeMarketingRecipientAddress("SMS", "353871234567", "IE"), "+353871234567")
assert.equal(normalizeMarketingRecipientAddress("SMS", "(202) 555-0123", "US"), "+12025550123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "+1 202 555 0123", "UK"), "+12025550123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "+44 (0) 7700 900123", "IE"), "+447700900123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "+353 (0) 87 123 4567", "UK"), "+353871234567")
// Studios on either side of the Irish border have both kinds of customer (Reformed: Donegal and
// Enniskillen), and a 12-digit 3538... or 447... number can only be an Irish or UK mobile.
assert.equal(normalizeMarketingRecipientAddress("SMS", "353871234567", "UK"), "+353871234567")
assert.equal(normalizeMarketingRecipientAddress("SMS", "447700900123", "IE"), "+447700900123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "087 123 4567", "UK"), "+353871234567")
assert.equal(normalizeMarketingRecipientAddress("SMS", "07700 900123", "IE"), "+447700900123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "353871234567"), "")
assert.equal(normalizeMarketingRecipientAddress("SMS", "7700900123", "US"), "+17700900123")
assert.equal(normalizeMarketingRecipientAddress("SMS", "07700 90012", "UK"), "")
assert.equal(normalizeMarketingRecipientAddress("SMS", "07700 9001234", "UK"), "")
assert.equal(normalizeMarketingRecipientAddress("SMS", "087 123 456", "IE"), "")
assert.equal(normalizeMarketingRecipientAddress("SMS", "087 123 45678", "IE"), "")
assert.equal(normalizeMarketingRecipientAddress("SMS", "202 555 012", "US"), "")
assert.equal(normalizeMarketingRecipientAddress("SMS", "202 555 01234", "US"), "")
assert.equal(normalizeMarketingRecipientAddress("SMS", "call-me", "UK"), "")
assert.equal(normalizeMarketingRecipientAddress("SMS", "07700 900123"), "")
// SMS consent is saved as given even without a phone number; it simply cannot be
// used until there is one (canReachMarketingClient still requires a phone).
assert.equal(marketingConsentCreateData({ emailOptIn: true, smsOptIn: true, phone: "", source: "CLIENT_SIGNUP" }).marketingSmsOptIn, true)
assert.equal(canReachMarketingClient("SMS", { isActive: true, marketingSmsOptIn: true, phone: "" }), false)
assert.equal(marketingConsentUpdateData({
  body: { marketingSmsOptIn: true },
  current: {
    marketingEmailOptIn: true,
    marketingSmsOptIn: false,
    marketingConsentSource: "OWNER",
    marketingConsentUpdatedAt: new Date(),
  },
  phone: "",
  source: "CLIENT_PROFILE",
}).marketingSmsOptIn, true)

const optOutUrl = buildMarketingOptOutUrl({
  baseUrl: "https://studio.example.com",
  studioId: "studio_1",
  clientId: "client_1",
  channel: "EMAIL",
  email: "client@example.com",
})
assert.ok(optOutUrl, "opt-out URL should be generated when JWT secret is configured")
assert.equal(new URL(optOutUrl!).pathname, "/api/marketing/opt-out")
const decodedOptOut = verifyMarketingOptOutToken(new URL(optOutUrl!).searchParams.get("token"))
assert.equal(decodedOptOut?.studioId, "studio_1")
assert.equal(decodedOptOut?.clientId, "client_1")
assert.equal(decodedOptOut?.channel, "EMAIL")
assert.match(
  appendMarketingOptOut({ body: "Hello", htmlBody: "<p>Hello</p>", channel: "EMAIL", optOutUrl }).htmlBody || "",
  /opt out of marketing messages/,
  "email marketing messages should include an opt-out link"
)
assert.match(
  appendMarketingOptOut({ body: "Hello", channel: "SMS", optOutUrl }).body,
  /Opt out:/,
  "SMS marketing messages should include an opt-out link"
)

const campaignRoute = readSource("src/app/api/studio/campaigns/[campaignId]/route.ts")
const campaignAudiencePreviewRoute = readSource("src/app/api/studio/campaigns/[campaignId]/audience-preview/route.ts")
const campaignDetailPage = readSource("src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx")
const marketingPage = readSource("src/app/(dashboard)/studio/marketing/page.tsx")
const campaignDelivery = readSource("src/lib/campaign-deliveries.ts")
const campaignDeliveryRendering = readSource("src/lib/campaign-delivery-rendering.ts")
const campaignAudienceCache = readSource("src/lib/marketing/campaign-audience-cache.ts")
const segments = readSource("src/lib/segments.ts")
assert.match(
  segments,
  /getClientCreditSummaries\(db,[\s\S]*credits: creditSummaries\.get\(client\.id\)\?\.total \?\? client\.credits/,
  "Credit-based segments must use the same canonical balance as booking"
)
assert.match(campaignDelivery, /campaign\.channel !== "EMAIL" && campaign\.channel !== "SMS"/, "campaign launch should reject unsupported channels before delivery")
assert.match(campaignDelivery, /campaign\.targetAll\s*\? \[\]\s*:\s*campaign\.targetSegments/, "target-all campaigns should explicitly ignore stale segment links")
assert.match(campaignDelivery, /marketingReachabilityWhere\(channel\)/, "campaign launch should apply a channel reachability DB filter")
assert.match(campaignDelivery, /canReachMarketingClient\(channel, client\)/, "campaign launch and workers should enforce final channel reachability")
assert.match(campaignDelivery, /No reachable recipients remain for this campaign channel/, "campaign launch should block empty reachable audiences")
assert.match(campaignDelivery, /totalRecipients: deliveryRows\.length/, "campaign stats should count durable reachable delivery rows only")
assert.match(campaignDelivery, /assignCampaignVersions\(recipients\)[\s\S]{0,120}recipients\.map\(\(item\) => \(\{ item, version: null/, "campaign launch should materialize only resolved recipients (split into A/B versions when testing)")
assert.match(campaignDelivery, /for \(const \{ item: \{ client, address \}, version \} of assigned\)/, "every queued delivery comes from a resolved recipient")
assert.match(campaignDelivery, /RESEND_IDEMPOTENCY_SAFETY_WINDOW_MS = 23 \* 60 \* 60 \* 1000/, "email retries should use a conservative 23-hour provider idempotency window")
assert.match(campaignDelivery, /if \(!claimedDelivery\.providerAttemptedAt\)[\s\S]*providerAttemptedAt: new Date\(\)/, "email retries should preserve the first provider-attempt timestamp")
assert.match(campaignDelivery, /claimedDelivery\.channel === "EMAIL" &&[\s\S]*emailProviderIdempotencyExpired\(claimedDelivery\.providerAttemptedAt\)/, "provider idempotency expiry should not change SMS handling")
assert.match(campaignDelivery, /channel === "EMAIL" && emailProviderIdempotencyExpired\(delivery\.providerAttemptedAt\)/, "expired queued email retries should fail before provider delivery")
assert.match(campaignDelivery, /const expiredEmail = await db\.campaignDelivery\.findMany\([\s\S]*providerAttemptedAt: \{ lte: emailIdempotencyExpiresBefore \}/, "stale recovery should fail email attempts outside the provider idempotency window")
assert.match(campaignDelivery, /expiredEmail: expiredEmail\.length/, "worker recovery should report expired email attempts")
assert.match(campaignDeliveryRendering, /appendMarketingOptOut/, "campaign rendering should append opt-out instructions")
assert.match(campaignRoute, /queueCampaignDeliveries/, "campaign launch API should use the durable delivery queue")

const audiencePreviewStart = campaignDelivery.indexOf("export async function previewCampaignAudience")
const audiencePreviewEnd = campaignDelivery.indexOf("export async function queueCampaignDeliveries")
assert.ok(audiencePreviewStart >= 0 && audiencePreviewEnd > audiencePreviewStart, "campaign audience preview should be a distinct read-only operation")
const audiencePreviewSource = campaignDelivery.slice(audiencePreviewStart, audiencePreviewEnd)
assert.match(audiencePreviewSource, /findCampaignForQueue\(campaignId, studioId\)/, "audience preview should remain scoped to the owner's studio")
assert.match(audiencePreviewSource, /campaign\.status !== "DRAFT"/, "audience preview should be limited to drafts")
assert.match(audiencePreviewSource, /resolveCampaignClients\(campaign\)/, "audience preview and launch should share the exact recipient resolver")
assert.match(audiencePreviewSource, /latestCampaign[\s\S]*status: "DRAFT"[\s\S]*latestCampaign\.updatedAt\.getTime\(\) !== campaign\.updatedAt\.getTime\(\)/, "audience preview should reject a concurrent edit or launch")
assert.match(audiencePreviewSource, /eligibleRecipients: recipients\.length/, "audience preview should return an aggregate eligible count")
assert.match(audiencePreviewSource, /excludedRecipients[\s\S]*matchedRecipients: recipients\.length \+ excludedRecipients/, "audience preview should explain the effect of campaign exclusions")
assert.doesNotMatch(audiencePreviewSource, /\$transaction|createMany|dispatchCampaignDeliveryBatch|sendCampaignDelivery/, "audience preview must not create or dispatch delivery work")

assert.match(campaignAudiencePreviewRoute, /export async function GET/, "audience preview should use a read-only GET route")
assert.match(campaignAudiencePreviewRoute, /session\.user\.role !== "OWNER"/, "audience preview should require an owner session")
assert.match(campaignAudiencePreviewRoute, /previewCampaignAudience\(\{ campaignId, studioId \}\)/, "audience preview route should derive its studio scope from the session")
assert.match(campaignAudiencePreviewRoute, /Cache-Control["']?: "private, no-store, max-age=0"/, "audience preview responses should not be cached")
assert.doesNotMatch(campaignAudiencePreviewRoute, /export async function POST/, "audience preview route should not expose a mutating method")

const refreshAudienceStart = campaignDetailPage.indexOf("const refreshAudience")
const refreshAudienceEnd = campaignDetailPage.indexOf("useEffect(() => {", refreshAudienceStart)
assert.ok(refreshAudienceStart >= 0 && refreshAudienceEnd > refreshAudienceStart, "campaign detail should provide a distinct audience preview operation")
const refreshAudienceSource = campaignDetailPage.slice(refreshAudienceStart, refreshAudienceEnd)
assert.match(refreshAudienceSource, /audience-preview/, "campaign detail should call the read-only audience preview route")
assert.match(refreshAudienceSource, /method: "GET"/, "refreshing an audience should never launch the campaign")
assert.match(refreshAudienceSource, /cache: "no-store"/, "the UI should always request a fresh audience preview")
assert.match(refreshAudienceSource, /audiencePreviewRequestRef/, "audience preview should ignore stale responses")
assert.doesNotMatch(refreshAudienceSource, /method: "POST"/, "the audience refresh handler must not queue deliveries")
assert.match(campaignDetailPage, /campaign\.status !== "DRAFT" \|\| editing/, "saved drafts should automatically check their audience outside edit mode")
assert.match(campaignDetailPage, /void refreshAudience\(campaign\)/, "campaign detail should automatically check the saved draft audience")
assert.match(campaignDetailPage, /0 \/ \{audiencePreview \? audiencePreview\.eligibleRecipients/, "draft campaign figure should display the automatically checked audience")
assert.match(campaignDetailPage, /audiencePreviewRequestRef\.current \+= 1[\s\S]*setLaunching\(true\)/, "launch should invalidate a background preview before performing its own final audience check")
assert.match(campaignDetailPage, /<Button onClick=\{handleLaunch\} disabled=\{launching \|\| launchUncertain\}>/, "a silent background refresh should not block launch, while an ambiguous launch must")
assert.match(campaignDetailPage, /const recoverAfterFailedLaunch[\s\S]*removeCachedCampaignAudiencePreview[\s\S]*setAudiencePreview\(null\)/, "a failed or ambiguous launch should discard and recheck the cached audience")
assert.match(campaignDetailPage, /setAudiencePreview\(null\)[\s\S]*setEditing\(true\)/, "editing a different audience should hide the saved draft count")
assert.match(campaignDetailPage, /recoverAfterFailedLaunch\(false\)[\s\S]*setLaunchUncertain\(true\)/, "a network-ambiguous launch should remain blocked until the page is reloaded or reconciled")
assert.match(campaignDetailPage, /response\.status >= 500[\s\S]*serverFailure && !latestCampaign[\s\S]*setLaunchUncertain\(true\)/, "a server failure with unknown durable state should keep launch blocked")
assert.match(campaignDetailPage, /No messages will be queued or sent\./, "draft preview should explain that it has no delivery side effects")
assert.match(campaignDetailPage, /Sending checks eligibility again\./, "draft preview should remain clearly point-in-time")
assert.match(campaignDetailPage, /readCachedCampaignAudiencePreview/, "campaign detail should show the last verified audience immediately")
assert.match(refreshAudienceSource, /writeCachedCampaignAudiencePreview/, "campaign detail should update its display cache after a verified refresh")
assert.doesNotMatch(refreshAudienceSource, /setAudiencePreview\(null\)/, "background refresh should preserve the last verified count")

const listAudienceStart = marketingPage.indexOf("const refreshDraftAudienceCounts")
const listAudienceEnd = marketingPage.indexOf("const fetchData", listAudienceStart)
assert.ok(listAudienceStart >= 0 && listAudienceEnd > listAudienceStart, "campaign list should have a distinct draft audience check")
const listAudienceSource = marketingPage.slice(listAudienceStart, listAudienceEnd)
assert.match(listAudienceSource, /audience-preview/, "campaign list should use the same read-only audience preview route")
assert.match(listAudienceSource, /method: "GET"/, "campaign list audience checks must remain read-only")
assert.match(listAudienceSource, /cache: "no-store"/, "campaign list should request current draft audiences")
assert.match(listAudienceSource, /campaignUpdatedAt !== campaign\.updatedAt/, "campaign list should reject a preview for a changed draft")
assert.match(listAudienceSource, /for \(const campaign of orderedDrafts\)/, "campaign list should avoid an unbounded burst of audience evaluations")
assert.doesNotMatch(listAudienceSource, /method: "POST"/, "campaign list audience checks must not queue deliveries")
assert.match(listAudienceSource, /readCachedCampaignAudiencePreview/, "campaign list should preserve its last verified audience while refreshing")
assert.match(listAudienceSource, /writeCachedCampaignAudiencePreview/, "campaign list should cache only a successfully verified audience")
assert.match(marketingPage, /setDraftAudienceCounts\(buildInitialDraftAudienceCounts\(nextCampaigns\)\)/, "campaign list should hydrate its count before first render")
assert.match(marketingPage, /campaign\.status === "DRAFT"/, "campaign list audience checks should be limited to drafts")
assert.match(marketingPage, /typeof draftAudienceCounts\[campaign\.id\] === "number"/, "campaign list should render the checked draft recipient count")
assert.match(marketingPage, /campaign\.totalRecipients/, "non-draft campaign rows should retain their durable queued recipient count")
assert.doesNotMatch(campaignAudienceCache, /email|phone|recipientAddress/, "the audience display cache must never store recipient details")

const automationJobs = readSource("src/lib/automation-jobs.ts")
assert.match(automationJobs, /canReachMarketingClient\(job\.channel, job\.client\)/, "automation sends should enforce marketing consent reachability")
assert.match(automationJobs, /Marketing consent not recorded/, "automation sends should skip clients without consent")
assert.match(automationJobs, /renderAutomationMessage\(\{[\s\S]*optOutUrl,/, "automation sends should append opt-out instructions")
assert.match(readSource("src/lib/marketing/automation-message.ts"), /appendMarketingOptOut\(/, "the automation message renderer appends the opt-out footer")

const clientSchema = readSource("prisma/schema.prisma")
assert.match(clientSchema, /marketingEmailOptIn\s+Boolean\s+@default\(false\)/, "client schema should default email marketing consent off")
assert.match(clientSchema, /marketingSmsOptIn\s+Boolean\s+@default\(false\)/, "client schema should default SMS marketing consent off")

const optOutRoute = readSource("src/app/api/marketing/opt-out/route.ts")
assert.match(optOutRoute, /marketingEmailOptIn: false/, "opt-out route should disable email marketing consent")
assert.match(optOutRoute, /marketingSmsOptIn: false/, "opt-out route should disable SMS marketing consent")

const twilioSmsWebhook = readSource("src/app/api/webhooks/twilio/sms/route.ts")
assert.match(twilioSmsWebhook, /validateRequest/, "Twilio SMS webhook should verify provider signatures")
assert.match(twilioSmsWebhook, /SMS_OPT_OUT_KEYWORDS/, "Twilio SMS webhook should recognize STOP-style opt-outs")
assert.match(twilioSmsWebhook, /marketingSmsOptIn: false/, "Twilio SMS webhook should clear SMS marketing consent")
assert.match(twilioSmsWebhook, /cancelPendingAutomationJobsForReply/, "Twilio SMS webhook should stop reply-sensitive automations")

console.log("Marketing reachability logic passed")
