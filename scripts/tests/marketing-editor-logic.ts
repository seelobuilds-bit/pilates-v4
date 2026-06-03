import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  buildPlainTextFromMarketingEmailBuilder,
  buildMarketingEmailHtml,
  createMarketingEmailBuilderDocument,
  getMarketingEmailBuilderPreset,
  parseMarketingEmailBuilderDocument,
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

const builder = createMarketingEmailBuilderDocument({ body: "Hi {firstName},\n\nBook at {bookingLink}" })
builder.settings.headerAlign = "center"
builder.blocks.push({
  id: "cta-test",
  type: "button",
  label: "Book for {firstName}",
  url: "{bookingLink}",
  buttonColor: "#123456",
  align: "center",
})
builder.blocks.push({
  id: "unsafe-image",
  type: "image",
  imageUrl: "javascript:alert(1)",
  altText: "<script>alert('x')</script>",
})

const builderHtml = buildMarketingEmailHtml({
  subject: "Builder test",
  body: buildPlainTextFromMarketingEmailBuilder(builder),
  branding: { studioName: "Builder Studio", primaryColor: "#123456" },
  builder,
})
assert.match(builderHtml, /current-email-builder:/, "builder HTML should persist structured editor metadata")
assert.match(builderHtml, /text-align:center/, "builder HTML should support centered logo/header alignment")
assert.match(builderHtml, /Book for Ava/, "builder HTML should render variables in CTA labels")
assert.match(builderHtml, /href="https:\/\/studio\.example\/book"/, "builder HTML should render variables in CTA URLs")
assert.doesNotMatch(builderHtml, /javascript:alert/, "builder HTML should reject unsafe URLs")
assert.doesNotMatch(builderHtml, /<script>/, "builder HTML should escape unsafe block content")
assert.equal(parseMarketingEmailBuilderDocument(builderHtml)?.blocks.length, builder.blocks.length, "builder metadata should reload block JSON")
assert.equal(parseMarketingEmailBuilderDocument(builderHtml)?.settings.headerAlign, "center", "builder metadata should reload logo alignment")
assert.equal(
  buildPlainTextFromMarketingEmailBuilder(builder).includes("Book for {firstName}: {bookingLink}"),
  true,
  "builder should derive a plain text fallback from blocks"
)
assert.equal(parseMarketingEmailBuilderDocument(html), null, "legacy generated HTML should keep loading without builder metadata")
assert.equal(getMarketingEmailBuilderPreset("newsletter").blocks.length >= 4, true, "builder should include reusable email presets")

const composer = readSource("src/components/studio/marketing-message-composer.tsx")
assert.match(composer, /TabsTrigger value="builder"/, "composer should expose a visual builder tab")
assert.match(composer, /TabsTrigger value="html"/, "composer should expose a raw HTML editing tab")
assert.match(composer, /getMarketingEmailBuilderPreset/, "composer should expose reusable email builder presets")
assert.match(composer, /createMarketingEmailBuilderBlock/, "composer should let owners add builder blocks")
assert.match(composer, /Logo alignment/, "composer should let owners align the logo/header")
assert.match(composer, /fetch\("\/api\/upload"/, "composer image blocks should upload images through the existing upload API")
assert.match(composer, /marketing\/email-images/, "composer image uploads should use the marketing email image folder")
assert.match(composer, /type="file"/, "composer image blocks should expose direct file upload")
assert.match(composer, /srcDoc=\{previewHtml\}/, "composer should render the live email preview from generated or raw HTML")
assert.match(composer, /sandbox=""/, "composer email preview should render in a sandboxed iframe")
assert.match(composer, /Preview uses studio colors and fonts/, "composer should describe the brand preview source")

const newCampaignPage = readSource("src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx")
assert.match(newCampaignPage, /fetch\("\/api\/studio\/settings"\)/, "new campaign page should load studio branding settings")
assert.match(newCampaignPage, /emailHtmlBody/, "new campaign page should track raw email HTML")
assert.match(newCampaignPage, /emailMode/, "new campaign page should track text vs HTML editing mode")
assert.match(newCampaignPage, /htmlBody:[\s\S]*buildMarketingEmailHtml/, "new campaign creation should persist generated branded HTML")
assert.match(newCampaignPage, /parseMarketingEmailBuilderDocument/, "new campaign page should reopen saved builder templates visually")
assert.match(newCampaignPage, /<MarketingMessageComposer[\s\S]*channel="EMAIL"/, "new campaign page should use the shared email composer")
assert.match(newCampaignPage, /<MarketingMessageComposer[\s\S]*channel="SMS"/, "new campaign page should use the shared SMS composer")

const detailPage = readSource("src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx")
assert.match(detailPage, /htmlBody: string \| null/, "campaign detail should load persisted HTML body")
assert.match(detailPage, /fetch\("\/api\/studio\/settings"\)/, "campaign detail should load studio branding settings")
assert.match(detailPage, /htmlBody:[\s\S]*buildMarketingEmailHtml/, "campaign edit should persist generated branded HTML")
assert.match(detailPage, /srcDoc=\{campaign\.htmlBody \|\| buildMarketingEmailHtml/, "campaign detail should preview persisted or generated HTML")

const automationNewPage = readSource("src/app/(dashboard)/studio/marketing/automations/new/page.tsx")
assert.match(automationNewPage, /<MarketingMessageComposer[\s\S]*channel=\{step\.channel\}/, "automation creation should use the shared composer for email and SMS steps")
assert.match(automationNewPage, /htmlBody:[\s\S]*buildMarketingEmailHtml/, "automation creation should persist generated step HTML for email")

const automationDetailPage = readSource("src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx")
assert.match(automationDetailPage, /parseMarketingEmailBuilderDocument/, "automation detail should reopen saved builder step HTML visually")
assert.match(automationDetailPage, /htmlBody:[\s\S]*buildMarketingEmailHtml/, "automation detail should persist generated step HTML for email")

console.log("Marketing editor logic passed")
