import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = path.resolve(__dirname, "../..")
const read = (file: string) => readFileSync(path.join(repoRoot, file), "utf8")

const schema = read("prisma/schema.prisma")
const sql = read("prisma/sql/add_campaign_exclusion_targets.sql")
const campaignRoute = read("src/app/api/studio/campaigns/route.ts")
const campaignDetailRoute = read("src/app/api/studio/campaigns/[campaignId]/route.ts")
const deliveries = read("src/lib/campaign-deliveries.ts")
const newCampaignPage = read("src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx")
const campaignDetailPage = read("src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx")
const exclusionPicker = read("src/components/studio/campaign-exclusion-picker.tsx")

assert.match(schema, /model CampaignExclusionTarget[\s\S]*@@id\(\[campaignId, excludedCampaignId\]\)/)
assert.match(schema, /exclusionTargets\s+CampaignExclusionTarget\[\] @relation\("CampaignExclusions"\)/)
assert.match(sql, /CHECK \("campaignId" <> "excludedCampaignId"\)/)
assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
assert.match(sql, /REVOKE ALL PRIVILEGES[\s\S]*FROM anon, authenticated/)

assert.match(campaignRoute, /normalizeCampaignExclusionIds\(excludedCampaignIds\)/)
assert.match(campaignRoute, /resolveCampaignExclusionsForStudio\([\s\S]*studioId,[\s\S]*channel/)
assert.match(campaignRoute, /normalizedExcludedCampaignIds\.length !== excludedCampaigns\.length/)
assert.match(campaignRoute, /exclusionTargets:[\s\S]*excludedCampaignId: excludedCampaign\.id/)
assert.match(campaignRoute, /excludedCampaigns: campaign\.exclusionTargets\.map/)

assert.match(campaignDetailRoute, /Only draft campaigns can be edited/)
assert.match(campaignDetailRoute, /campaignExclusionTarget\.deleteMany/)
assert.match(campaignDetailRoute, /campaignExclusionTarget\.createMany/)
assert.match(campaignDetailRoute, /campaignId,[\s\S]*excludedCampaignId: excludedCampaign\.id/)

assert.match(deliveries, /exclusionTargets:[\s\S]*excludedCampaignId: true/)
assert.match(deliveries, /status: \{ notIn: \["SKIPPED", "CANCELLED"\] \}/)
assert.match(deliveries, /excludedClientIds\.has\(client\.id\) \|\| excludedAddresses\.has\(address\)/)
assert.match(deliveries, /excludedRecipients \+= 1/)
assert.match(deliveries, /return \{ recipients, excludedRecipients \}/)
assert.match(deliveries, /No reachable recipients remain after applying the selected campaign exclusions/)

assert.match(newCampaignPage, /<CampaignExclusionPicker/)
assert.match(newCampaignPage, /excludedCampaignIds: campaign\.excludedCampaignIds\.filter/)
assert.match(campaignDetailPage, /excludedCampaignIds: form\.excludedCampaignIds/)
assert.match(campaignDetailPage, /removed by previous campaign exclusions/)
assert.match(exclusionPicker, /Exclude previous campaign recipients/)
assert.match(exclusionPicker, /Exclusions use both client identity and contact address/)

console.log("campaign exclusion regression checks passed")
