import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

const route = readSource("src/app/api/studio/campaigns/test-send/route.ts")
assert.match(route, /requireStudioFeatureGate\(studioId, "marketingEnabled", "Marketing"\)/, "test-send API should be marketing-gated")
assert.match(route, /session\.user\.role !== "OWNER"/, "test-send API should be owner-only")
assert.match(route, /renderMarketingPreviewVariables\(messageBody, promotionVariables\)/, "test-send API should render preview variables before sending")
assert.match(route, /db\.promotion\.findFirst/, "test-send API should load the selected active promotion")
assert.match(route, /buildCampaignPromotionBookingLink/, "test-send API should render the real promotion booking link")
assert.match(route, /\[Test\]/, "test-send API should label outbound tests")
assert.match(route, /sendEmail\(studioId/, "test-send API should use studio email routing")
assert.match(route, /sendSMS\(studioId/, "test-send API should use studio SMS routing")
assert.match(route, /EMAIL_PATTERN/, "test-send API should validate email recipients")

const newCampaign = readSource("src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx")
assert.match(newCampaign, /handleTestSend/, "new campaign page should expose a test-send action")
assert.match(newCampaign, /fetch\("\/api\/studio\/campaigns\/test-send"/, "new campaign page should call the test-send API")
assert.match(newCampaign, /Email test/, "new campaign page should support email test sends")
assert.match(newCampaign, /SMS test/, "new campaign page should support SMS test sends")
assert.match(newCampaign, /buildMarketingEmailHtml\({[\s\S]*preheader: campaign\.emailPreheader/, "new campaign page should test the same branded email HTML payload")
assert.match(newCampaign, /promotionId: campaign\.promotionId \|\| null/, "new campaign test sends should include the selected promotion")

const campaignDetail = readSource("src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx")
assert.match(campaignDetail, /handleTestSend/, "campaign detail page should expose a test-send action")
assert.match(campaignDetail, /fetch\("\/api\/studio\/campaigns\/test-send"/, "campaign detail page should call the test-send API")
assert.match(campaignDetail, /without changing campaign stats/, "campaign detail should clarify tests do not affect campaign stats")
assert.match(campaignDetail, /campaign\.htmlBody \|\| buildMarketingEmailHtml/, "campaign detail should test persisted or generated email HTML")

const featureGateMatrix = readSource("scripts/tests/feature-gate-matrix-logic.ts")
assert.match(featureGateMatrix, /src\/app\/api\/studio\/campaigns\/test-send\/route\.ts/, "feature-gate matrix should cover campaign test-send API")

console.log("Marketing test-send logic passed")
