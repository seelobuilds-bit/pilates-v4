import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  buildMarketingEmailHtml,
  renderMarketingPreviewVariables,
} from "../../src/lib/marketing-message-preview"

const repoRoot = process.cwd()

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

const html = buildMarketingEmailHtml({
  subject: "Welcome, {firstName}",
  preheader: "Book at {bookingLink}",
  body: "Hi {firstName},\n\nJoin us for {className}.",
  branding: {
    studioName: "The Current Test Studio",
    primaryColor: "#123456",
    canvasColor: "#f8fafc",
    surfaceColor: "#ffffff",
    textColor: "#111827",
    mutedColor: "#64748b",
    bodyFontFamily: "DM Sans",
    displayFontFamily: "Instrument Serif",
  },
})

assert.match(html, /Welcome, Ava/, "email HTML preview should render subject variables")
assert.match(html, /Book at https:\/\/studio\.example\/book/, "email HTML preview should render preheader variables")
assert.match(html, /The Current Test Studio/, "email HTML preview should include studio branding")
assert.match(html, /#123456/, "email HTML preview should include the studio primary color")
assert.match(html, /DM Sans/, "email HTML preview should include the studio body font")
assert.match(html, /Instrument Serif/, "email HTML preview should include the studio display font")
assert.doesNotMatch(
  buildMarketingEmailHtml({ body: "<script>alert('x')</script>" }),
  /<script>/,
  "plain-text generated HTML should escape script tags"
)
assert.equal(renderMarketingPreviewVariables("Hi {{firstName}} from {studioName}"), "Hi Ava from Current Studio")

const composer = readSource("src/components/studio/marketing-message-composer.tsx")
assert.match(composer, /TabsTrigger value="html"/, "composer should expose a raw HTML editing tab")
assert.match(composer, /srcDoc=\{previewHtml\}/, "composer should render the live email preview from generated or raw HTML")
assert.match(composer, /sandbox=""/, "composer email preview should render in a sandboxed iframe")
assert.match(composer, /Preview uses studio colors and fonts/, "composer should describe the brand preview source")

const newCampaignPage = readSource("src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx")
assert.match(newCampaignPage, /fetch\("\/api\/studio\/settings"\)/, "new campaign page should load studio branding settings")
assert.match(newCampaignPage, /emailHtmlBody/, "new campaign page should track raw email HTML")
assert.match(newCampaignPage, /emailMode/, "new campaign page should track text vs HTML editing mode")
assert.match(newCampaignPage, /htmlBody:[\s\S]*buildMarketingEmailHtml/, "new campaign creation should persist generated branded HTML")
assert.match(newCampaignPage, /<MarketingMessageComposer[\s\S]*channel="EMAIL"/, "new campaign page should use the shared email composer")
assert.match(newCampaignPage, /<MarketingMessageComposer[\s\S]*channel="SMS"/, "new campaign page should use the shared SMS composer")

const detailPage = readSource("src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx")
assert.match(detailPage, /htmlBody: string \| null/, "campaign detail should load persisted HTML body")
assert.match(detailPage, /fetch\("\/api\/studio\/settings"\)/, "campaign detail should load studio branding settings")
assert.match(detailPage, /htmlBody:[\s\S]*buildMarketingEmailHtml/, "campaign edit should persist generated branded HTML")
assert.match(detailPage, /srcDoc=\{campaign\.htmlBody \|\| buildMarketingEmailHtml/, "campaign detail should preview persisted or generated HTML")

console.log("Marketing editor logic passed")
