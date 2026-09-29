import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const readSource = (file: string) => readFileSync(join(root, file), "utf8")

// The template lists use the Next.js "@/" alias; resolve it before loading them.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  const resolvedRequest = request.startsWith("@/") ? join(root, "src", request.slice(2)) : request
  return originalResolveFilename.call(this, resolvedRequest, parent, isMain, options)
}

/* eslint-disable @typescript-eslint/no-require-imports */
const layout = require("../../src/lib/email-layout") as typeof import("../../src/lib/email-layout")
const templates = require("../../src/lib/system-email-templates") as typeof import("../../src/lib/system-email-templates")
const legacy = require("../../src/lib/system-email-templates-legacy") as typeof import("../../src/lib/system-email-templates-legacy")
/* eslint-enable @typescript-eslint/no-require-imports */

const branding = { studioName: "Riverflow", primaryColor: "#7E8B6A", logoUrl: "https://cdn.example.com/riverflow.png" }

// --- the shell ------------------------------------------------------------------------
const shell = layout.renderEmailShell({ branding, contentHtml: "<p>Hello</p>", preheader: "See you soon", title: "Hi" })
assert.ok(layout.isFullHtmlDocument(shell), "the shell is a complete document")
assert.match(shell, /<img src="https:\/\/cdn\.example\.com\/riverflow\.png" alt="Riverflow"/, "the studio logo leads the email")
assert.match(shell, /Sent by Riverflow/, "every email says which studio sent it")
assert.match(shell, /background:#7E8B6A/, "the studio colour is used")
assert.match(shell, /display:none[^>]*>See you soon</, "the inbox preview line is hidden text at the top")
assert.doesNotMatch(shell, /#e3120b/i, "a studio email never carries the platform red")

const noLogo = layout.renderEmailShell({ branding: { studioName: "Riverflow" }, contentHtml: "" })
assert.match(noLogo, />Riverflow<\/span>/, "without a logo the studio name is the header")
assert.doesNotMatch(noLogo, /<img /, "no broken image when there is no logo")

assert.match(layout.renderEmailShell({ branding: layout.PLATFORM_EMAIL_BRANDING, contentHtml: "" }), /Sent by Current/, "platform emails are from Current")

// --- wrapping rules ------------------------------------------------------------------
const custom = "<!DOCTYPE html><html><body><p>My own design</p></body></html>"
assert.equal(layout.ensureBrandedEmailHtml(custom, branding), custom, "a studio's own complete design is sent exactly as written")
const wrapped = layout.ensureBrandedEmailHtml("<p>Just a note</p>", branding)
assert.ok(layout.isFullHtmlDocument(wrapped) && wrapped.includes("Just a note") && wrapped.includes("Sent by Riverflow"), "a bare fragment gets the branded card")

const theme = layout.resolveEmailTheme(branding)
assert.doesNotMatch(layout.emailTextBlock("Hi <script>alert(1)</script>", theme), /<script>/, "a typed message is escaped")
assert.match(layout.emailTextBlock("Line one\n\nLine two", theme), /Line one<\/p><p[^>]*>Line two/, "blank lines make paragraphs")
assert.match(layout.emailButton("Go", "javascript:alert(1)", theme), /href="#"/, "unsafe links are dropped")
assert.match(layout.emailButton("Go", "{{manageUrl}}", theme), /href="\{\{manageUrl\}\}"/, "template variables survive as links")
assert.equal(layout.emailDetails([{ label: "Address", value: "" }], theme), "", "empty rows are left out")
assert.match(layout.emailHtmlToText(shell), /^[\s\S]*Hello[\s\S]*Sent by Riverflow/, "the plain-text version is readable")
assert.doesNotMatch(layout.emailHtmlToText(shell), /See you soon|<|display:none/, "hidden preview text and tags do not leak into plain text")

// --- the everyday templates ---------------------------------------------------------
assert.equal(templates.DEFAULT_SYSTEM_EMAIL_TEMPLATES.length, 11, "all eleven everyday emails are defined once")
for (const template of templates.DEFAULT_SYSTEM_EMAIL_TEMPLATES) {
  assert.ok(!layout.isFullHtmlDocument(template.htmlBody), `${template.type} is stored as content only, so branding is applied when it is sent`)
  assert.doesNotMatch(template.htmlBody, /linear-gradient|#e3120b|#dc2626|#10b981|#0891b2/i, `${template.type} has no hard-coded header colours`)
  assert.doesNotMatch(template.htmlBody + template.body + template.subject, /Zenith|Current Studio|studio\.example/, `${template.type} has no demo wording`)
  for (const token of template.htmlBody.match(/\{\{([a-zA-Z]+)\}\}/g) || []) {
    const key = token.slice(2, -2)
    assert.ok(key === "primaryColor" || template.variables.includes(key), `${template.type} lists ${token} as an available variable`)
  }
}
const cancelledByStudio = templates.getDefaultSystemEmailTemplate("CLASS_CANCELLED_BY_STUDIO")
assert.doesNotMatch(String(cancelledByStudio?.body), /refunded automatically/, "a studio cancellation no longer promises a cash refund")
assert.match(String(cancelledByStudio?.body), /class credit has been returned/, "it says a class credit was returned")
assert.match(String(templates.getDefaultSystemEmailTemplate("CLASS_CANCELLED_BY_CLIENT")?.htmlBody), /\{\{refundMessage\}\}/, "member cancellations say what happened to the credit or money")

// --- recognising an untouched original design ----------------------------------------------
for (const original of [...legacy.LEGACY_SYSTEM_EMAIL_TEMPLATES, ...legacy.LEGACY_STUDIO_SETUP_EMAIL_TEMPLATES, ...legacy.EARLIER_BRANDED_EMAIL_TEMPLATES]) {
  assert.ok(templates.isUntouchedLegacySystemEmailHtml(original.type, original.htmlBody), `${original.type} original design is recognised`)
  assert.ok(templates.isUntouchedLegacySystemEmailHtml(original.type, original.htmlBody.replace(/\n/g, "\r\n  ")), "whitespace differences do not matter")
}
const original = legacy.LEGACY_SYSTEM_EMAIL_TEMPLATES.find((entry) => entry.type === "BOOKING_CONFIRMATION")!
const edited = { ...original, htmlBody: original.htmlBody.replace("Your booking is confirmed!", "You are in. Bring grip socks!") }
assert.equal(templates.upgradeLegacySystemEmailTemplate(edited).changed, false, "a design the studio has edited is never replaced")
const keptSubject = templates.upgradeLegacySystemEmailTemplate({ ...original, subject: "See you on the reformer" })
assert.equal(keptSubject.changed, true)
assert.equal(keptSubject.template.subject, "See you on the reformer", "a subject line the studio wrote is kept")
assert.ok(!layout.isFullHtmlDocument(keptSubject.template.htmlBody), "the untouched design moves to the new look")
assert.equal(templates.upgradeLegacySystemEmailTemplate(templates.DEFAULT_SYSTEM_EMAIL_TEMPLATES[0]).changed, false, "a template already in the new look is left alone")

// --- the waitlist email --------------------------------------------------------------
const waitlistDefault = templates.getDefaultSystemEmailTemplate("WAITLIST_NOTIFICATION")!
for (const field of [waitlistDefault.htmlBody, waitlistDefault.body]) {
  assert.match(field, /\{\{claimUrl\}\}/, "the waitlist email links to booking the spot")
  assert.match(field, /\{\{position\}\}/, "the waitlist email says where the customer was on the waitlist")
}
assert.match(waitlistDefault.subject, /\{\{date\}\}/, "the waitlist subject says which day, for customers waiting on several classes")
const earlierWaitlist = legacy.EARLIER_BRANDED_EMAIL_TEMPLATES.find((entry) => entry.type === "WAITLIST_NOTIFICATION")!
const followsDefault = templates.upgradeLegacySystemEmailTemplate({ ...earlierWaitlist, name: "Waitlist Spot Available" })
assert.equal(followsDefault.changed, true, "an untouched copy of the earlier waitlist email follows the new default")
assert.equal(followsDefault.template.subject, waitlistDefault.subject)
assert.equal(followsDefault.template.htmlBody, waitlistDefault.htmlBody)
const studioWaitlist = { ...earlierWaitlist, htmlBody: earlierWaitlist.htmlBody.replace("A spot is now free", "Good news, a reformer is free") }
assert.equal(templates.upgradeLegacySystemEmailTemplate(studioWaitlist).changed, false, "a waitlist email the studio edited is kept as written")
assert.equal(templates.upgradeLegacySystemEmailTemplate(waitlistDefault).changed, false, "the new waitlist default is left alone")

// --- wiring ---------------------------------------------------------------------------
const email = readSource("src/lib/email.ts")
assert.match(email, /ensureBrandedEmailHtml\(html, await loadStudioEmailBranding\(studioId\)/, "every email leaving the main sender gets the branded look")
assert.doesNotMatch(email, /linear-gradient\(135deg, #e3120b/, "no hand-built red header designs remain in the sender")
assert.match(email, /requiredVariables: creditReturned \? \["refundMessage"\] : \[\]/, "an old cancellation template that cannot mention a returned credit is skipped")
assert.match(email, /templateType: "WAITLIST_NOTIFICATION",\s+to: normalizedClientEmail,\s+requiredVariables: \["claimUrl"\]/, "the waitlist email is the studio's own template, unless it has lost the claim link")
assert.match(readSource("src/lib/communications.ts"), /ensureBrandedEmailHtml\(/, "the second sending path is branded too")
assert.match(readSource("src/lib/studio-setup.ts"), /DEFAULT_SYSTEM_EMAIL_TEMPLATES/, "new studios are seeded from the one shared list")
assert.match(readSource("src/app/api/studio/email-templates/route.ts"), /upgradeLegacySystemEmailTemplate\(stored\)/, "the settings screen upgrades untouched originals")
assert.match(readSource("src/app/(dashboard)/studio/settings/emails/page.tsx"), /ensureBrandedEmailHtml\(fillPreviewVariables\(html\), branding\)/, "the settings preview shows the studio's real look")
assert.doesNotMatch(readSource("src/app/(dashboard)/studio/settings/emails/page.tsx"), /Zenith Pilates/, "the settings preview no longer shows a made-up studio")
for (const file of ["src/lib/gift-credit-purchases.ts", "src/lib/client-forms.ts"]) {
  assert.doesNotMatch(readSource(file), /font-family:Arial/, `${file} no longer sends hand-styled Arial emails`)
}

// --- the inbox preview line and the Create Automation button -------------------------------------
for (const file of [
  "src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx",
  "src/app/(dashboard)/studio/marketing/templates/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/templates/[templateId]/page.tsx",
  "src/app/(dashboard)/studio/marketing/automations/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx",
]) {
  assert.match(readSource(file), /onPreheaderChange=/, `${file} lets you type the inbox preview line`)
}
const composer = readSource("src/components/studio/marketing-message-composer.tsx")
assert.match(composer, /if \(nextBody !== body\) onBodyChange\(nextBody\)/, "the builder's starter content counts as written, so Create is not greyed out")
const newAutomation = readSource("src/app/(dashboard)/studio/marketing/automations/new/page.tsx")
assert.match(newAutomation, /Still needed before you can create this:/, "the page says what is missing instead of a silent greyed-out button")
assert.match(newAutomation, /Save and switch on/, "an automation can be created and switched on in one go (after confirming)")

console.log("Email branded layout logic passed")
