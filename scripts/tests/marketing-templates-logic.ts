import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

const listRoute = readSource("src/app/api/studio/message-templates/route.ts")
assert.match(listRoute, /requireStudioFeatureGate\(session\.user\.studioId, "marketingEnabled", "Marketing"\)/, "template list/create API should be marketing-gated")
assert.match(listRoute, /db\.messageTemplate\.findMany/, "template list API should read MessageTemplate records")
assert.match(listRoute, /db\.messageTemplate\.create/, "template create API should persist MessageTemplate records")
assert.match(listRoute, /extractVariables/, "template create API should persist detected message variables")
assert.match(listRoute, /Email templates require a subject/, "template create API should validate email subjects")

const detailRoute = readSource("src/app/api/studio/message-templates/[templateId]/route.ts")
assert.match(detailRoute, /where: \{ id: templateId, studioId: auth\.studioId \}/, "template detail API should scope reads to the owner studio")
assert.match(detailRoute, /db\.messageTemplate\.update/, "template detail API should edit MessageTemplate records")
assert.match(detailRoute, /db\.campaign\.updateMany[\s\S]*templateId: null/, "template deletion should detach existing campaign references")
assert.match(detailRoute, /db\.automation\.updateMany[\s\S]*templateId: null/, "template deletion should detach existing automation references")
assert.match(detailRoute, /db\.messageTemplate\.delete/, "template detail API should delete the saved template")

const campaignListRoute = readSource("src/app/api/studio/campaigns/route.ts")
assert.match(campaignListRoute, /resolveTemplateForStudio/, "campaign create should validate saved template ownership")
assert.match(campaignListRoute, /type: channel === "SMS" \? "SMS" : "EMAIL"/, "campaign create should validate template channel")
assert.match(campaignListRoute, /templateId: template\?\.id \|\| null/, "campaign create should persist only validated template ids")

const campaignDetailRoute = readSource("src/app/api/studio/campaigns/[campaignId]/route.ts")
assert.match(campaignDetailRoute, /resolveTemplateForStudio/, "campaign edit should validate saved template ownership")
assert.match(campaignDetailRoute, /hasTemplateField[\s\S]*templateId: template\?\.id \|\| null/, "campaign edit should persist only validated template ids when provided")

const automationListRoute = readSource("src/app/api/studio/automations/route.ts")
assert.match(automationListRoute, /resolveMessageTemplateForStudio/, "automation create should validate saved template ownership")
assert.match(automationListRoute, /templateId: resolvedMessageTemplate\?\.id \|\| null/, "automation create should persist only validated template ids")

const automationDetailRoute = readSource("src/app/api/studio/automations/[automationId]/route.ts")
assert.match(automationDetailRoute, /resolveMessageTemplateForStudio/, "automation edit should validate saved template ownership")
assert.match(automationDetailRoute, /hasMessageTemplateField[\s\S]*templateId: resolvedMessageTemplate\?\.id \|\| null/, "automation edit should persist only validated template ids when provided")

const marketingPage = readSource("src/app/(dashboard)/studio/marketing/page.tsx")
assert.match(marketingPage, /fetch\('\/api\/studio\/message-templates', \{ cache: "no-store" \}\)/, "marketing page should load saved templates fresh, so a template just created is listed")
assert.match(marketingPage, /setTemplates\(data\.templates \|\| \[\]\)/, "marketing page should render API templates")

const newTemplatePage = readSource("src/app/(dashboard)/studio/marketing/templates/new/page.tsx")
assert.match(newTemplatePage, /fetch\("\/api\/studio\/message-templates"/, "new template page should create templates through the API")
assert.match(newTemplatePage, /<MarketingMessageComposer/, "new template page should use the shared branded composer")
assert.doesNotMatch(newTemplatePage, /setTimeout/, "new template page should not use mock save behavior")

const detailTemplatePage = readSource("src/app/(dashboard)/studio/marketing/templates/[templateId]/page.tsx")
assert.match(detailTemplatePage, /fetch\(`\/api\/studio\/message-templates\/\$\{templateId\}`\)/, "template detail page should fetch the live template")
assert.match(detailTemplatePage, /method: "PATCH"/, "template detail page should save edits through the API")
assert.match(detailTemplatePage, /method: "DELETE"/, "template detail page should delete through the API")
assert.doesNotMatch(detailTemplatePage, /templateData/, "template detail page should not use hard-coded template fixtures")

const newCampaignPage = readSource("src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx")
assert.match(newCampaignPage, /fetch\("\/api\/studio\/message-templates"\)/, "campaign create should load saved templates")
assert.match(newCampaignPage, /templateId: payload\.templateId \|\| null/, "campaign create should submit selected template ids")
assert.doesNotMatch(newCampaignPage, /availableTemplates/, "campaign create should not use hard-coded template fixtures")

const featureGateMatrix = readSource("scripts/tests/feature-gate-matrix-logic.ts")
assert.match(featureGateMatrix, /src\/app\/api\/studio\/message-templates\/route\.ts/, "feature gate matrix should cover template list/create API")
assert.match(featureGateMatrix, /src\/app\/api\/studio\/message-templates\/\[templateId\]\/route\.ts/, "feature gate matrix should cover template detail API")

console.log("Marketing templates logic passed")
