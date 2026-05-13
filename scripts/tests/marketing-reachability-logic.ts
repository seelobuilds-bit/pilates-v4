import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  canReachMarketingClient,
  marketingReachabilityWhere,
} from "../../src/lib/marketing/reachability"
import { marketingConsentCreateData, marketingConsentUpdateData } from "../../src/lib/marketing/consent"

const repoRoot = process.cwd()

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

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
assert.equal(marketingConsentCreateData({ emailOptIn: true, smsOptIn: true, phone: "", source: "CLIENT_SIGNUP" }).marketingSmsOptIn, false)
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
}).marketingSmsOptIn, false)

const campaignRoute = readSource("src/app/api/studio/campaigns/[campaignId]/route.ts")
assert.match(campaignRoute, /campaign\.channel !== "EMAIL" && campaign\.channel !== "SMS"/, "campaign send should reject unsupported channels before delivery")
assert.match(campaignRoute, /marketingReachabilityWhere\(campaignChannel\)/, "campaign send should apply a channel reachability DB filter")
assert.match(campaignRoute, /reachableClients = clients\.filter\(\(client\) => canReachMarketingClient\(campaignChannel, client\)\)/, "campaign send should filter final recipients by channel reachability")
assert.match(campaignRoute, /No reachable recipients for this campaign channel/, "campaign send should block empty reachable audiences")
assert.match(campaignRoute, /totalRecipients: reachableClients\.length/, "campaign stats should count reachable recipients only")
assert.match(campaignRoute, /for \(const client of reachableClients\)/, "campaign send loop should only iterate reachable recipients")

const automationJobs = readSource("src/lib/automation-jobs.ts")
assert.match(automationJobs, /canReachMarketingClient\(job\.channel, job\.client\)/, "automation sends should enforce marketing consent reachability")
assert.match(automationJobs, /Marketing consent not recorded/, "automation sends should skip clients without consent")

const clientSchema = readSource("prisma/schema.prisma")
assert.match(clientSchema, /marketingEmailOptIn\s+Boolean\s+@default\(false\)/, "client schema should default email marketing consent off")
assert.match(clientSchema, /marketingSmsOptIn\s+Boolean\s+@default\(false\)/, "client schema should default SMS marketing consent off")

console.log("Marketing reachability logic passed")
