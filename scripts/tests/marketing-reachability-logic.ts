import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  canReachMarketingClient,
  marketingReachabilityWhere,
} from "../../src/lib/marketing/reachability"

const repoRoot = process.cwd()

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

assert.equal(canReachMarketingClient("EMAIL", { email: "client@example.com", isActive: true }), true)
assert.equal(canReachMarketingClient("EMAIL", { email: "not-an-email", isActive: true }), false)
assert.equal(canReachMarketingClient("EMAIL", { email: "client@example.com", isActive: false }), false)
assert.equal(canReachMarketingClient("SMS", { phone: "+15551234567", isActive: true }), true)
assert.equal(canReachMarketingClient("SMS", { phone: "   ", isActive: true }), false)
assert.equal(canReachMarketingClient("SMS", { phone: "+15551234567", isActive: false }), false)
assert.deepEqual(marketingReachabilityWhere("EMAIL"), { email: { not: "" } })
assert.deepEqual(marketingReachabilityWhere("SMS"), { phone: { not: null } })

const campaignRoute = readSource("src/app/api/studio/campaigns/[campaignId]/route.ts")
assert.match(campaignRoute, /campaign\.channel !== "EMAIL" && campaign\.channel !== "SMS"/, "campaign send should reject unsupported channels before delivery")
assert.match(campaignRoute, /marketingReachabilityWhere\(campaignChannel\)/, "campaign send should apply a channel reachability DB filter")
assert.match(campaignRoute, /reachableClients = clients\.filter\(\(client\) => canReachMarketingClient\(campaignChannel, client\)\)/, "campaign send should filter final recipients by channel reachability")
assert.match(campaignRoute, /No reachable recipients for this campaign channel/, "campaign send should block empty reachable audiences")
assert.match(campaignRoute, /totalRecipients: reachableClients\.length/, "campaign stats should count reachable recipients only")
assert.match(campaignRoute, /for \(const client of reachableClients\)/, "campaign send loop should only iterate reachable recipients")

console.log("Marketing reachability logic passed")
