// Turns an automation step plus its variables into the exact message a customer
// receives. The job worker and the builder's "Send a test" both call this, so a
// test can never drift from the real thing.

import { renderAutomationTemplate } from "./automation-variables"
import { appendMarketingOptOut } from "./opt-out"
import { linkifyEmailHtml } from "../plain-words"
import { textLink } from "../texts/wording"

export type AutomationMessageVars = Record<string, string | null | undefined>

const FORM_LINK_TOKEN = /\{\{formLink\}\}|\{formLink\}/
const REVIEW_LINK_TOKEN = /\{\{reviewLink\}\}|\{reviewLink\}/

// What a link reads as when the copy has {bookingLink} etc. in the text of an email.
const LINK_LABELS: Record<string, string> = {
  bookingLink: "Book a class",
  reviewLink: "Leave a review",
  formLink: "Complete your form",
  referralLink: "Your invite link",
}

function automationLinkLabels(vars: AutomationMessageVars) {
  const labels: Record<string, string> = {}
  for (const [key, label] of Object.entries(LINK_LABELS)) {
    const value = vars[key]
    if (value) labels[value] = key === "formLink" && vars.formTitle ? `Complete ${vars.formTitle}` : label
  }
  return labels
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** True when the copy already places the form link itself ({formLink} or {{formLink}}). */
export function copyUsesAutomationFormLink(...texts: Array<string | null | undefined>) {
  return texts.some((text) => Boolean(text && FORM_LINK_TOKEN.test(text)))
}

/** Adds HTML at the end of an email, inside </body> when the email is a full document. */
function insertBeforeBodyEnd(html: string, addition: string) {
  const closing = html.search(/<\/body>/i)
  return closing >= 0 ? `${html.slice(0, closing)}${addition}${html.slice(closing)}` : `${html}${addition}`
}

function texts(input: { subject: string | null; body: string; htmlBody: string | null }) {
  return [input.subject, input.body, input.htmlBody].filter((text): text is string => Boolean(text))
}

export function renderAutomationMessage(input: {
  channel: "EMAIL" | "SMS"
  subject: string | null
  body: string
  htmlBody: string | null
  vars: AutomationMessageVars
  optOutUrl: string | null
  /** The studio's own last line for marketing texts, e.g. "Reply STOP to opt out" (src/lib/texts). */
  smsFooter?: string | null
  /** Review requests: add the review link when the copy doesn't include {reviewLink}. */
  addReviewLink?: boolean
}) {
  const { vars } = input
  // Texts: links without "https://" in front, so they read shorter (they still open).
  const bodyVars: AutomationMessageVars =
    input.channel === "SMS"
      ? Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, LINK_LABELS[key] && value ? textLink(value) : value]))
      : vars
  const subject = input.subject ? renderAutomationTemplate(input.subject, vars) : null
  let body = renderAutomationTemplate(input.body, bodyVars)
  let htmlBody = input.htmlBody ? renderAutomationTemplate(input.htmlBody, vars, { escapeHtml: true }) : null

  // A linked form is added at the end unless the copy already shows the link.
  if (vars.formLink && !copyUsesAutomationFormLink(input.body, input.htmlBody)) {
    const formTitle = vars.formTitle || "your form"
    const htmlBefore = htmlBody || `<p>${escapeHtml(body).replace(/\n/g, "<br>")}</p>`
    body = `${body}\n\nComplete ${formTitle}: ${bodyVars.formLink}`.trim()
    htmlBody = `${htmlBefore}<p><a href="${escapeHtml(vars.formLink)}">Complete ${escapeHtml(formTitle)}</a></p>`
  }

  // A review request always carries its link: added at the end when the copy doesn't place it.
  if (input.addReviewLink && vars.reviewLink && !texts(input).some((text) => REVIEW_LINK_TOKEN.test(text))) {
    body = `${body}\n\nLeave a review: ${bodyVars.reviewLink}`.trim()
    htmlBody = htmlBody ? insertBeforeBodyEnd(htmlBody, `<p style="text-align:center;margin:24px 0"><a href="${escapeHtml(vars.reviewLink)}">Leave a review</a></p>`) : null
  }

  // Emails: an address typed out as text becomes short link text ("Book a class").
  if (htmlBody && input.channel === "EMAIL") htmlBody = linkifyEmailHtml(htmlBody, automationLinkLabels(vars))

  const withOptOut = appendMarketingOptOut({ body, htmlBody, channel: input.channel, optOutUrl: input.optOutUrl, smsFooter: input.smsFooter })
  return { subject, body: withOptOut.body, htmlBody: withOptOut.htmlBody }
}
