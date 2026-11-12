import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  MARKETING_PREVIEW_VARIABLES,
  renderMarketingPreviewVariables,
  buildMarketingEmailHtml,
  buildPlainTextFromMarketingEmailBuilder,
  createMarketingEmailBuilderDocument,
  parseMarketingEmailBuilderDocument,
  parseMarketingEmailGeneratedMetadata,
} from "../../src/lib/marketing-message-preview"
import {
  buildCampaignTemplateVariables,
  CAMPAIGN_COMPOSER_URL_VARIABLES,
  CAMPAIGN_COMPOSER_VARIABLES,
  findUnresolvedCampaignTemplateVariables,
  findUnsupportedCampaignTemplateVariables,
  renderCampaignHtmlTemplate,
  renderCampaignTextTemplate,
  usesReferralLinkVariable,
} from "../../src/lib/marketing/campaign-template"
import { appendMarketingOptOut } from "../../src/lib/marketing/opt-out"

const repoRoot = process.cwd()

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

const studio = {
  name: "River & Flow <Studio>",
  subdomain: "riverflow",
  country: "UK",
}
const location = {
  name: "London <South>",
  address: "1 & 2 High Street",
  city: "London",
  state: "Greater London",
  zipCode: "SW1 1AA",
}
const firstRecipient = buildCampaignTemplateVariables({
  client: { firstName: "Alice & <Admin>", lastName: "O'Neil" },
  studio,
  location,
  baseUrl: "https://app.current.test",
})
const secondRecipient = buildCampaignTemplateVariables({
  client: { firstName: "Bob", lastName: 'Smith "Junior"' },
  studio,
  location,
  baseUrl: "https://app.current.test",
})
const promotionalRecipient = buildCampaignTemplateVariables({
  client: { firstName: "Cara", lastName: "Jones" },
  studio,
  location,
  promotion: { code: "WELCOME 20/+" },
  baseUrl: "https://app.current.test/",
})

assert.equal(firstRecipient.bookingLink, "https://app.current.test/riverflow/book")
assert.equal(firstRecipient.locationName, "London <South>")
assert.equal(promotionalRecipient.promoCode, "WELCOME 20/+")
assert.equal(
  promotionalRecipient.promoBookingLink,
  "https://app.current.test/riverflow/book?promo=WELCOME+20%2F%2B",
  "promotion booking links should be studio-scoped and URL encode the code",
)
assert.equal(
  renderCampaignTextTemplate("Use {promoCode}: {promoBookingLink}", promotionalRecipient),
  "Use WELCOME 20/+: https://app.current.test/riverflow/book?promo=WELCOME+20%2F%2B",
  "promotion variables should render in campaign text",
)
assert.equal(
  firstRecipient.locationAddress,
  "1 & 2 High Street, London, Greater London SW1 1AA, United Kingdom",
  "campaign locations should be formatted from the selected studio location",
)

const textTemplate = "Hi {firstName} {{lastName}} from {studioName}. Book: {{bookingLink}} at {locationName}."
const firstText = renderCampaignTextTemplate(textTemplate, firstRecipient)
const secondText = renderCampaignTextTemplate(textTemplate, secondRecipient)
assert.match(firstText, /Hi Alice & <Admin> O'Neil/, "plain text should resolve single- and double-brace variables")
assert.match(firstText, /https:\/\/app\.current\.test\/riverflow\/book/, "plain text should include the real studio booking link")
assert.match(secondText, /Hi Bob Smith "Junior"/, "each delivery should use its own recipient")
assert.notEqual(firstText, secondText, "two recipients must not receive the same personalized content")

const htmlTemplate = [
  "<p>{firstName} {{lastName}} from {studioName}</p>",
  '<p data-location="{locationName}">{locationAddress}</p>',
  '<a href="{{bookingLink}}">Book</a>',
].join("")
const firstHtml = renderCampaignHtmlTemplate(htmlTemplate, firstRecipient)
const secondHtml = renderCampaignHtmlTemplate(htmlTemplate, secondRecipient)
assert.match(firstHtml, /Alice &amp; &lt;Admin&gt;/, "recipient values must be HTML escaped")
assert.match(firstHtml, /O&#39;Neil/, "recipient apostrophes must be HTML escaped")
assert.match(firstHtml, /River &amp; Flow &lt;Studio&gt;/, "studio values must be HTML escaped")
assert.match(firstHtml, /London &lt;South&gt;/, "location values must be HTML escaped")
assert.match(firstHtml, /1 &amp; 2 High Street/, "location addresses must be HTML escaped")
assert.notEqual(firstHtml, secondHtml, "HTML should be rendered separately for each recipient")

const generatedSavedPreview = buildMarketingEmailHtml({
  subject: "Hello {firstName}",
  preheader: "Book at {{bookingLink}}",
  body: "Hi {firstName} from {studioName}.",
  branding: { studioName: studio.name },
  renderMode: "preview",
})
assert.match(generatedSavedPreview, /Hello Ava/, "the browser preview should contain sample values")
assert.match(generatedSavedPreview, /studio\.example/, "the browser preview should contain its sample URL")

const generatedMetadata = parseMarketingEmailGeneratedMetadata(generatedSavedPreview)
assert.ok(generatedMetadata, "generated email metadata should survive preview rendering")
const rebuiltGeneratedTemplate = buildMarketingEmailHtml({
  subject: "Hello {firstName}",
  preheader: generatedMetadata.preheader,
  body: "Hi {firstName} from {studioName}.",
  branding: { studioName: studio.name },
  renderMode: "template",
})
assert.match(rebuiltGeneratedTemplate, /Hello \{firstName\}/, "delivery rebuild should restore generated placeholders")
assert.doesNotMatch(rebuiltGeneratedTemplate, /Hello Ava/, "preview recipient samples must not leak into generated delivery HTML")
assert.doesNotMatch(rebuiltGeneratedTemplate, /studio\.example/, "preview URL samples must not leak into generated delivery HTML")
const deliveredGeneratedHtml = renderCampaignHtmlTemplate(rebuiltGeneratedTemplate, firstRecipient)
assert.match(deliveredGeneratedHtml, /Hello Alice &amp; &lt;Admin&gt;/, "generated email should render the actual recipient")
assert.match(deliveredGeneratedHtml, /https:\/\/app\.current\.test\/riverflow\/book/, "generated email should render the actual booking link")

const builder = createMarketingEmailBuilderDocument({
  body: "Hi {firstName} from {studioName}.",
})
builder.blocks.push({
  id: "recipient-cta",
  type: "button",
  label: "Book for {{firstName}}",
  url: "{bookingLink}",
})
const builderSavedPreview = buildMarketingEmailHtml({
  subject: "Builder for {firstName}",
  body: buildPlainTextFromMarketingEmailBuilder(builder),
  branding: { studioName: studio.name },
  builder,
  renderMode: "preview",
})
assert.match(builderSavedPreview, /Book for Ava/, "the visual builder preview should contain sample values")
const recoveredBuilder = parseMarketingEmailBuilderDocument(builderSavedPreview)
assert.ok(recoveredBuilder, "builder metadata should survive preview rendering")
const rebuiltBuilderTemplate = buildMarketingEmailHtml({
  subject: "Builder for {firstName}",
  body: buildPlainTextFromMarketingEmailBuilder(recoveredBuilder),
  branding: { studioName: studio.name },
  builder: recoveredBuilder,
  renderMode: "template",
})
assert.match(rebuiltBuilderTemplate, /Book for \{\{firstName\}\}/, "delivery rebuild should restore builder placeholders")
assert.match(rebuiltBuilderTemplate, /href="\{bookingLink\}"/, "delivery rebuild should retain builder URL placeholders")
assert.doesNotMatch(rebuiltBuilderTemplate, /Book for Ava/, "preview samples must not leak into builder delivery HTML")
assert.doesNotMatch(rebuiltBuilderTemplate, /studio\.example/, "preview URLs must not leak into builder delivery HTML")
const deliveredBuilderHtml = renderCampaignHtmlTemplate(rebuiltBuilderTemplate, secondRecipient)
assert.match(deliveredBuilderHtml, /Book for Bob/, "builder email should render the actual recipient")
assert.match(deliveredBuilderHtml, /href="https:\/\/app\.current\.test\/riverflow\/book"/, "builder email should render the actual booking link")

assert.deepEqual(
  findUnsupportedCampaignTemplateVariables("Hi {className}", "Use {{couponCode}}"),
  ["className", "couponCode"],
  "campaigns should reject variables that the delivery renderer cannot resolve",
)
const variablesWithoutLocation = buildCampaignTemplateVariables({
  client: { firstName: "Alice", lastName: "O'Neil" },
  studio,
  baseUrl: "https://app.current.test",
})
assert.deepEqual(
  findUnresolvedCampaignTemplateVariables(["Visit {locationName} at {{locationAddress}}"], variablesWithoutLocation),
  ["locationName", "locationAddress"],
  "location variables should be rejected when a campaign has no selected location",
)
assert.deepEqual(
  findUnresolvedCampaignTemplateVariables([textTemplate, htmlTemplate], firstRecipient),
  [],
  "all documented variables should resolve when recipient, studio, and location context is present",
)

// Sunday Reminder (Reformed, 8 Nov 2026): credit placeholders are campaign variables now, filled
// in per recipient. Without the recipient's credits they stay unresolved, never sample values.
assert.deepEqual(
  findUnsupportedCampaignTemplateVariables("You've got {creditsLeft}", "Your {packName} runs out on {packExpiryDate}"),
  [],
  "credit placeholders are supported in campaigns",
)
const creditTemplate = "Hi {firstName}, you've got {creditsLeft}. Ps your credits expire on {packExpiryDate}."
assert.deepEqual(
  findUnresolvedCampaignTemplateVariables([creditTemplate], variablesWithoutLocation),
  ["creditsLeft", "packExpiryDate"],
  "credit placeholders must not render without the recipient's credits",
)
const creditRecipient = buildCampaignTemplateVariables({
  client: { firstName: "Ava", lastName: "Byrne" },
  studio,
  credits: { creditsLeft: "3 credits", packName: "5 Class Pack", packExpiryDate: "Friday, 13 November 2026" },
  baseUrl: "https://app.current.test",
})
assert.equal(
  renderCampaignTextTemplate(creditTemplate, creditRecipient),
  "Hi Ava, you've got 3 credits. Ps your credits expire on Friday, 13 November 2026.",
  "credit placeholders render the recipient's own credits",
)

// Personal refer a friend link (Nov 2026): each recipient's own /r/ link, never a shared one.
assert.deepEqual(findUnsupportedCampaignTemplateVariables("Pass this on: {referralLink}"), [], "{referralLink} is a campaign placeholder")
assert.deepEqual(
  findUnresolvedCampaignTemplateVariables(["Pass this on: {referralLink}"], variablesWithoutLocation),
  ["referralLink"],
  "without the recipient's own link the message is refused, never sent with the raw token",
)
const referralRecipient = buildCampaignTemplateVariables({
  client: { firstName: "Ava", lastName: "Byrne" },
  studio,
  referralLink: "https://app.current.test/r/AVA7K2Q",
  baseUrl: "https://app.current.test",
})
assert.equal(renderCampaignTextTemplate("Pass this on: {referralLink}", referralRecipient), "Pass this on: https://app.current.test/r/AVA7K2Q")
assert.equal(
  renderCampaignHtmlTemplate('<a href="{{referralLink}}">Share</a>', referralRecipient),
  '<a href="https://app.current.test/r/AVA7K2Q">Share</a>',
  "both brace styles fill in, in links too",
)
assert.ok(usesReferralLinkVariable(null, "x", "<a href=\"{{referralLink}}\">"), "spotted in either brace style")
assert.ok(!usesReferralLinkVariable("{bookingLink}", undefined), "only when it is used")
assert.ok(!(CAMPAIGN_COMPOSER_VARIABLES as readonly string[]).includes("{referralLink}"), "not a chip: it has its own button, shown only when refer a friend is on")
assert.ok(!(CAMPAIGN_COMPOSER_URL_VARIABLES as readonly string[]).includes("{referralLink}"))
assert.match(MARKETING_PREVIEW_VARIABLES.referralLink, /^https:\/\/studio\.example\/r\//, "previews show a made-up sample link")
assert.equal(renderMarketingPreviewVariables("{referralLink}"), MARKETING_PREVIEW_VARIABLES.referralLink)
const previewEmail = buildMarketingEmailHtml({
  subject: "Bring a friend",
  body: "Share it",
  builder: { ...createMarketingEmailBuilderDocument({ body: "Share it" }), blocks: [{ id: "b1", type: "button", label: "Share", url: "{referralLink}" }] },
  renderMode: "preview",
})
assert.match(previewEmail, /href="https:\/\/studio\.example\/r\/AVA7K2Q"/, "a button can use the personal link (sample in the preview)")
const templateEmail = buildMarketingEmailHtml({
  subject: "Bring a friend",
  body: "Share it",
  builder: { ...createMarketingEmailBuilderDocument({ body: "Share it" }), blocks: [{ id: "b1", type: "button", label: "Share", url: "{referralLink}" }] },
  renderMode: "template",
})
assert.equal(
  renderCampaignHtmlTemplate(templateEmail, referralRecipient).includes('href="https://app.current.test/r/AVA7K2Q"'),
  true,
  "the saved button keeps the placeholder and gets each recipient's own link at send time",
)
assert.doesNotMatch(renderCampaignHtmlTemplate(templateEmail, referralRecipient), /\{referralLink\}/)

const campaignTestSend = readSource("src/app/api/studio/campaigns/test-send/route.ts")
assert.match(campaignTestSend, /referralLink: buildAutomationTestLinkUrl\(baseUrl, "referral"\)/, "a test send gets a sample page, and no link is made for the owner")

const queueSource = readSource("src/lib/campaign-deliveries.ts")
assert.match(queueSource, /CAMPAIGN_CREDIT_VARIABLE_KEYS\.has\(key\)[\s\S]*loadCampaignRecipientCredits/, "the queue loads credits only when a credit placeholder is used")
assert.match(queueSource, /for \(const key of \["packExpiryDate", "packName"\] as const\)[\s\S]{0,300}throw new CampaignDeliveryError/, "a blank expiry date blocks the send instead of going out empty")
assert.match(queueSource, /findUnsupportedCampaignTemplateVariables\(\.\.\.campaignTemplates\)[\s\S]*throw new CampaignDeliveryError/, "unsupported placeholders are a clear error before anything is queued")
assert.match(queueSource, /catch \(error\) \{[\s\S]{0,200}Campaign delivery could not be prepared[\s\S]{0,200}throw new CampaignDeliveryError/, "a recipient that cannot be rendered is a clear error, not a 500")

const optOutUrl = "https://app.current.test/api/marketing/opt-out?token=safe&channel=email"
const optedOutEmail = appendMarketingOptOut({
  body: firstText,
  htmlBody: `<!doctype html><html><body>${firstHtml}</body></html>`,
  optOutUrl,
  channel: "EMAIL",
})
assert.match(optedOutEmail.body, /opt out of marketing messages here:/i, "email text should include an opt-out link")
assert.match(optedOutEmail.htmlBody || "", /token=safe&amp;channel=email/, "the HTML opt-out URL should be escaped")
assert.ok(
  (optedOutEmail.htmlBody || "").indexOf("opt out of marketing messages") <
    (optedOutEmail.htmlBody || "").indexOf("</body>"),
  "the opt-out footer should be inserted inside the HTML body",
)
assert.match(
  appendMarketingOptOut({ body: "Hello", optOutUrl, channel: "SMS" }).body,
  /Opt out: https:\/\/app\.current\.test/,
  "SMS should include the same recipient-specific opt-out URL",
)

const deliveryRenderer = readSource("src/lib/campaign-delivery-rendering.ts")
assert.match(deliveryRenderer, /if \(builder \|\| generated\)[\s\S]*renderMode: "template"/, "generated and builder emails should be rebuilt from template metadata")
assert.match(deliveryRenderer, /findUnsupportedCampaignTemplateVariables/, "delivery should reject unsupported placeholders")
assert.match(deliveryRenderer, /findUnresolvedCampaignTemplateVariables/, "delivery should reject unresolved placeholders")
assert.match(deliveryRenderer, /appendMarketingOptOut\(/, "delivery should append the opt-out footer after personalization")
assert.match(deliveryRenderer, /"List-Unsubscribe": `<\$\{params\.unsubscribeUrl\}>`/, "campaign email should send a List-Unsubscribe header")
assert.match(deliveryRenderer, /"List-Unsubscribe-Post": "List-Unsubscribe=One-Click"/, "campaign email should support one-click unsubscribe")
assert.match(deliveryRenderer, /from: params\.fromAddress/, "campaign email should use the studio sender captured for the delivery")
assert.match(deliveryRenderer, /idempotencyKey: params\.idempotencyKey/, "campaign email should pass its stable provider idempotency key")

const emailSource = readSource("src/lib/email.ts")
assert.match(emailSource, /from && from\.trim\(\) !== studioFrom\.from/, "explicit campaign senders must exactly match current studio routing")
assert.match(emailSource, /resend\.emails\.send\([\s\S]*idempotencyKey \? \{ idempotencyKey \} : undefined/, "Resend should receive the idempotency key as request options")

const routingSource = readSource("src/lib/studio-email-routing.ts")
assert.match(routingSource, /config\.domainStatus === "verified"/, "custom studio senders must use a verified Resend domain")
assert.match(routingSource, /!!config\.resendDomainId/, "custom studio senders must be linked to a Resend domain")
assert.match(routingSource, /`\$\{studio\.subdomain\}@\$\{FALLBACK_EMAIL_DOMAIN\}`/, "unverified studios should use their own per-studio fallback address")

console.log("Campaign delivery rendering logic passed")
