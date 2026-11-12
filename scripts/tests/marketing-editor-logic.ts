import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  REFERRAL_LINK_OFF_WARNING,
  shouldWarnReferralLinkOff,
  smsLengthWithPersonalLinks,
} from "../../src/lib/marketing/campaign-template"
import {
  buildPlainTextFromMarketingEmailBuilder,
  buildMarketingEmailHtml,
  createMarketingEmailBuilderBlock,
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

assert.match(html, /Welcome, \{firstName\}/, "persisted email HTML should retain subject variables")
assert.match(html, /Book at \{bookingLink\}/, "persisted email HTML should retain preheader variables")
assert.doesNotMatch(html, /Welcome, Ava/, "persisted email HTML must not contain preview recipient samples")
assert.doesNotMatch(html, /studio\.example/, "persisted email HTML must not contain preview URL samples")
assert.match(html, /The Current Test Studio/, "email HTML preview should include studio branding")
assert.match(html, /#123456/, "email HTML preview should include the studio primary color")
assert.match(html, /DM Sans/, "email HTML preview should include the studio body font")
assert.match(html, /Instrument Serif/, "email HTML preview should include the studio display font")

const htmlPreview = buildMarketingEmailHtml({
  subject: "Welcome, {firstName}",
  preheader: "Book at {bookingLink}",
  body: "Hi {firstName},\n\nJoin us for {className}.",
  branding: { studioName: "The Current Test Studio" },
  renderMode: "preview",
})
assert.match(htmlPreview, /Welcome, Ava/, "email HTML preview should render subject variables")
assert.match(htmlPreview, /Book at https:\/\/studio\.example\/book/, "email HTML preview should render preheader variables")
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
const builderPreviewHtml = buildMarketingEmailHtml({
  subject: "Builder test",
  body: buildPlainTextFromMarketingEmailBuilder(builder),
  branding: { studioName: "Builder Studio", primaryColor: "#123456" },
  builder,
  renderMode: "preview",
})
assert.match(builderHtml, /current-email-builder:/, "builder HTML should persist structured editor metadata")
assert.match(builderHtml, /text-align:center/, "builder HTML should support centered logo/header alignment")
assert.match(builderHtml, /Book for \{firstName\}/, "persisted builder HTML should retain CTA label variables")
assert.match(builderHtml, /href="\{bookingLink\}"/, "persisted builder HTML should retain CTA URL variables")
assert.doesNotMatch(builderHtml, /Book for Ava/, "persisted builder HTML must not contain preview recipient samples")
assert.doesNotMatch(builderHtml, /studio\.example/, "persisted builder HTML must not contain preview URL samples")
assert.match(builderPreviewHtml, /Book for Ava/, "builder preview HTML should render variables in CTA labels")
assert.match(builderPreviewHtml, /href="https:\/\/studio\.example\/book"/, "builder preview HTML should render variables in CTA URLs")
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

const defaultBuilder = createMarketingEmailBuilderDocument()
const defaultBuilderBody = buildPlainTextFromMarketingEmailBuilder(defaultBuilder)
const defaultBuilderHtml = buildMarketingEmailHtml({
  subject: "Default builder",
  body: defaultBuilderBody,
  builder: defaultBuilder,
})
const parsedDefaultBuilder = parseMarketingEmailBuilderDocument(defaultBuilderHtml)
assert.ok(defaultBuilderBody.trim(), "default builder content should provide a plain-text campaign body")
assert.ok(parsedDefaultBuilder, "generated builder HTML should retain enough metadata to recover its plain-text body")
assert.equal(
  buildPlainTextFromMarketingEmailBuilder(parsedDefaultBuilder),
  defaultBuilderBody,
  "campaigns should be able to recover their plain-text body from generated builder HTML",
)

type CampaignEmailDraft = { emailBody: string; emailHtmlBody: string }
const queuedCampaignUpdates: Array<(current: CampaignEmailDraft) => CampaignEmailDraft> = [
  (current) => ({ ...current, emailBody: defaultBuilderBody }),
  (current) => {
    const builderDocument = parseMarketingEmailBuilderDocument(defaultBuilderHtml)
    return {
      ...current,
      emailBody: builderDocument
        ? buildPlainTextFromMarketingEmailBuilder(builderDocument)
        : current.emailBody,
      emailHtmlBody: defaultBuilderHtml,
    }
  },
]
const queuedCampaignResult = queuedCampaignUpdates.reduce(
  (current, update) => update(current),
  { emailBody: "", emailHtmlBody: "" },
)
assert.equal(queuedCampaignResult.emailBody, defaultBuilderBody, "queued builder updates should preserve the campaign body")
assert.equal(queuedCampaignResult.emailHtmlBody, defaultBuilderHtml, "queued builder updates should preserve the campaign HTML")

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
assert.match(composer, /data-testid="marketing-email-composer"/, "composer should expose a stable workspace selector for layout QA")
assert.match(composer, /Focus mode/, "composer should offer a distraction-free desktop workspace")
assert.match(composer, /fixed inset-0 z-\[100\]/, "focus mode should use the available viewport instead of its parent card width")
assert.match(
  composer,
  /xl:grid-cols-\[minmax\(540px,1\.15fr\)_minmax\(420px,0\.85fr\)\]/,
  "wide composers should give both the editor and preview useful desktop widths",
)
assert.match(composer, /xl:sticky xl:top-6/, "desktop preview should remain visible while owners edit longer emails")
assert.match(composer, /h-\[620px\]/, "desktop preview should be tall enough to review a meaningful portion of the email")

const builderSyncStart = composer.indexOf("useEffect(() => {", composer.indexOf("const persistBuilder"))
const builderSyncEnd = composer.indexOf("const previewHtml", builderSyncStart)
assert.notEqual(builderSyncStart, -1, "composer should contain a builder synchronization effect")
assert.notEqual(builderSyncEnd, -1, "builder synchronization should end before preview generation")
const builderSyncEffect = composer.slice(builderSyncStart, builderSyncEnd)
assert.match(builderSyncEffect, /emailMode !== "builder"/, "builder synchronization should run only in builder mode")
assert.match(
  builderSyncEffect,
  /const nextHtml = buildMarketingEmailHtml\(\{[\s\S]*builder,/,
  "builder synchronization should generate structured HTML",
)
assert.match(
  builderSyncEffect,
  /renderMode: "template"/,
  "builder synchronization should persist unresolved recipient placeholders",
)
assert.match(
  builderSyncEffect,
  /onHtmlBodyChange\?\.\(nextHtml\)/,
  "initial builder HTML should be published to the campaign",
)
assert.ok(
  builderSyncEffect.indexOf("const nextHtml") < builderSyncEffect.indexOf("onHtmlBodyChange?.(nextHtml)"),
  "builder HTML should be generated before it is published",
)
assert.match(
  composer,
  /const previewHtml =[\s\S]*renderMode: "preview"/,
  "the live composer preview should substitute safe sample values without changing persisted HTML",
)

const newCampaignPage = readSource("src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx")
assert.match(newCampaignPage, /fetch\("\/api\/studio\/settings"\)/, "new campaign page should load studio branding settings")
assert.match(newCampaignPage, /emailHtmlBody/, "new campaign page should track raw email HTML")
assert.match(newCampaignPage, /emailMode/, "new campaign page should track text vs HTML editing mode")
assert.match(newCampaignPage, /htmlBody:[\s\S]*buildMarketingEmailHtml/, "new campaign creation should persist generated branded HTML")
assert.match(newCampaignPage, /htmlBody:[\s\S]*buildMarketingEmailHtml\(\{[\s\S]*renderMode: "template"/, "new campaigns should persist template placeholders rather than preview samples")
assert.match(newCampaignPage, /parseMarketingEmailBuilderDocument/, "new campaign page should reopen saved builder templates visually")
assert.match(newCampaignPage, /<MarketingMessageComposer[\s\S]*channel="EMAIL"/, "new campaign page should use the shared email composer")
assert.match(newCampaignPage, /<MarketingMessageComposer[\s\S]*channel="SMS"/, "new campaign page should use the shared SMS composer")
assert.match(
  newCampaignPage,
  /step === 3 \? "mx-auto max-w-\[1600px\]" : "mx-auto max-w-3xl"/,
  "campaign content should use the wide desktop workspace without stretching simpler setup steps",
)

const emailComposerStart = newCampaignPage.indexOf('<MarketingMessageComposer\n                    channel="EMAIL"')
const emailComposerEnd = newCampaignPage.indexOf("/>", emailComposerStart)
assert.notEqual(emailComposerStart, -1, "new campaign page should contain the email composer")
assert.notEqual(emailComposerEnd, -1, "new campaign email composer should have a closing tag")
const campaignEmailComposer = newCampaignPage.slice(emailComposerStart, emailComposerEnd)
const bodyHandlerStart = campaignEmailComposer.indexOf("onBodyChange=")
const bodyHandlerEnd = campaignEmailComposer.indexOf("onHtmlBodyChange=", bodyHandlerStart)
const htmlHandlerStart = bodyHandlerEnd
const htmlHandlerEnd = campaignEmailComposer.indexOf("onEmailModeChange=", htmlHandlerStart)
assert.notEqual(bodyHandlerStart, -1, "campaign email composer should handle plain-text body changes")
assert.notEqual(bodyHandlerEnd, -1, "campaign body handler should end before the HTML handler")
assert.notEqual(htmlHandlerEnd, -1, "campaign HTML handler should end before the mode handler")
const campaignBodyHandler = campaignEmailComposer.slice(bodyHandlerStart, bodyHandlerEnd)
const campaignHtmlHandler = campaignEmailComposer.slice(htmlHandlerStart, htmlHandlerEnd)
assert.match(
  campaignBodyHandler,
  /setCampaign\(\(current\) => \(\{ \.\.\.current, emailBody: value \}\)\)/,
  "campaign body changes should use a functional state update",
)
assert.match(
  campaignHtmlHandler,
  /parseMarketingEmailBuilderDocument\(value\)[\s\S]*setCampaign\(\(current\) => \(\{[\s\S]*emailBody: builderDocument[\s\S]*buildPlainTextFromMarketingEmailBuilder\(builderDocument\)[\s\S]*: current\.emailBody,[\s\S]*emailHtmlBody: value/,
  "campaign HTML changes should atomically recover and preserve the builder's plain-text body",
)
assert.doesNotMatch(
  campaignEmailComposer,
  /setCampaign\(\{ \.\.\.campaign, email(?:Body|HtmlBody): value \}\)/,
  "paired campaign builder updates must not use a stale campaign snapshot",
)

const stepThreeStart = newCampaignPage.indexOf("case 3:")
const stepThreeEnd = newCampaignPage.indexOf("case 4:", stepThreeStart)
assert.notEqual(stepThreeStart, -1, "new campaign validation should contain content step rules")
assert.notEqual(stepThreeEnd, -1, "new campaign content validation should end before schedule validation")
const stepThreeValidation = newCampaignPage.slice(stepThreeStart, stepThreeEnd)
assert.match(
  stepThreeValidation,
  /!campaign\.emailSubject \|\| !campaign\.emailBody/,
  "email campaigns should still require a subject and a plain-text body",
)
assert.match(stepThreeValidation, /!campaign\.smsBody/, "SMS and combined campaigns should still require SMS content")

const detailPage = readSource("src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx")
assert.match(detailPage, /htmlBody: string \| null/, "campaign detail should load persisted HTML body")
assert.match(detailPage, /loadInto<StudioSettingsResponse>\("\/api\/studio\/settings"[\s\S]*setStudioBranding\(/, "campaign detail should load studio branding settings")
assert.match(detailPage, /htmlBody:[\s\S]*buildMarketingEmailHtml/, "campaign edit should persist generated branded HTML")
assert.match(detailPage, /htmlBody:[\s\S]*buildMarketingEmailHtml\(\{[\s\S]*renderMode: "template"/, "campaign edits should persist template placeholders rather than preview samples")
assert.match(detailPage, /srcDoc=\{renderMarketingPreviewVariables\([\s\S]*campaign\.htmlBody \|\| buildMarketingEmailHtml/, "campaign detail should render sample values only in the displayed preview")

const automationNewPage = readSource("src/app/(dashboard)/studio/marketing/automations/new/page.tsx")
assert.match(automationNewPage, /<MarketingMessageComposer[\s\S]*channel=\{step\.channel\}/, "automation creation should use the shared composer for email and SMS steps")
assert.match(automationNewPage, /htmlBody:[\s\S]*buildMarketingEmailHtml/, "automation creation should persist generated step HTML for email")

const automationDetailPage = readSource("src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx")
assert.match(automationDetailPage, /parseMarketingEmailBuilderDocument/, "automation detail should reopen saved builder step HTML visually")
assert.match(automationDetailPage, /htmlBody:[\s\S]*buildMarketingEmailHtml/, "automation detail should persist generated step HTML for email")

for (const editorSurface of [
  "src/app/(dashboard)/studio/marketing/templates/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/templates/[templateId]/page.tsx",
  "src/app/(dashboard)/studio/marketing/automations/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx",
]) {
  assert.match(
    readSource(editorSurface),
    /max-w-\[1600px\]/,
    `${editorSurface} should allow the shared email workspace to use wide desktop screens`,
  )
}

// A personal refer a friend link while refer a friend is off (Nov 2026): one clear warning in the
// shared composer, only once we know it is off (never while still checking).
{
  assert.equal(
    REFERRAL_LINK_OFF_WARNING,
    "This message has a personal refer a friend link, but refer a friend is switched off. It won't send until you switch it on in Marketing > Offers > Refer a friend.",
  )
  assert.equal(shouldWarnReferralLinkOff(false, "Hi", "Pass it on: {referralLink}", null), true, "off + link in the body")
  assert.equal(shouldWarnReferralLinkOff(false, "Your link {referralLink}", "", ""), true, "off + link in the subject")
  assert.equal(shouldWarnReferralLinkOff(false, "", "", '<a href="{{referralLink}}">Share</a>'), true, "off + link in the HTML")
  assert.equal(shouldWarnReferralLinkOff(null, "", "Pass it on: {referralLink}", ""), false, "still checking: no warning")
  assert.equal(shouldWarnReferralLinkOff(undefined, "", "Pass it on: {referralLink}", ""), false, "editors that don't check: no warning")
  assert.equal(shouldWarnReferralLinkOff(true, "", "Pass it on: {referralLink}", ""), false, "on: no warning")
  assert.equal(shouldWarnReferralLinkOff(false, "Hi {firstName}", "Book at {bookingLink}", "<p>Hi</p>"), false, "no personal link: no warning")
  // A builder Button pointing at the personal link ends up in the saved HTML, which is checked too.
  const builder = createMarketingEmailBuilderDocument({ body: "Bring a friend" })
  builder.blocks.push({ ...createMarketingEmailBuilderBlock("button"), label: "Share", url: "{referralLink}" })
  const builderBody = buildPlainTextFromMarketingEmailBuilder(builder)
  const builderHtml = buildMarketingEmailHtml({ subject: "Hi", body: builderBody, builder, renderMode: "template" })
  assert.equal(shouldWarnReferralLinkOff(false, "Hi", builderBody, builderHtml), true, "a builder button with the personal link warns")

  const composerSource = readSource("src/components/studio/marketing-message-composer.tsx")
  assert.match(composerSource, /const referralLinkOff = shouldWarnReferralLinkOff\(personalReferralLink, subject, body, htmlBody\)/)
  assert.equal((composerSource.match(/\{referralLinkOff \? <ReferralLinkOffWarning \/> : null\}/g) || []).length, 2, "shown under the text message and above the email")
  assert.match(composerSource, /personalReferralLink = null,/, "editors that don't check never warn")
  const hookSource = readSource("src/components/studio/use-personal-referral-link.ts")
  assert.match(hookSource, /useState<boolean \| null>\(null\)/, "still loading is null, not off")
  assert.match(hookSource, /if \(!cancelled && data\) setLive\(data\.live === true\)/, "a failed check stays unknown")

  // Texts: a personal link counts as 40 characters (the real link is about 35 to 40), not 14.
  assert.equal(smsLengthWithPersonalLinks("Hi"), 2)
  assert.equal(smsLengthWithPersonalLinks("{referralLink}"), 40)
  assert.equal(smsLengthWithPersonalLinks("Share {referralLink} or {{referralLink}}"), 6 + 40 + 4 + 40)
  const nearLimit = `${"x".repeat(130)} {referralLink}`
  assert.equal(nearLimit.length, 145, "looks like it fits in one text")
  assert.ok(smsLengthWithPersonalLinks(nearLimit) > 160, "but is counted as over 160")
  assert.match(composerSource, /const smsLength = smsLengthWithPersonalLinks\(body\)[\s\S]{0,600}\{smsLength\}\/160 characters/)
  assert.doesNotMatch(composerSource, /\{body\.length\}\/160/)
}

console.log("Marketing editor logic passed")
