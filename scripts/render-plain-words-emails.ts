// Renders before/after copies of the emails the plain-words work changed, to HTML files.
// Sends nothing and needs no database. Usage:
//   npx ts-node -r tsconfig-paths/register --compiler-options '{"module":"CommonJS","baseUrl":"."}' \
//     scripts/render-plain-words-emails.ts <output folder>
import fs from "node:fs"
import path from "node:path"
import {
  emailButton,
  emailDetails,
  emailHeading,
  emailMuted,
  emailNotice,
  emailParagraph,
  emailTextBlock,
  renderEmailShell,
  resolveEmailTheme,
  PLATFORM_EMAIL_BRANDING,
  type EmailBranding,
} from "../src/lib/email-layout"
import { renderAutomationMessage } from "../src/lib/marketing/automation-message"
import { formatFriendlyDate, formatFriendlyTime, linkifyEmailHtml } from "../src/lib/plain-words"
import { formatDateInTimeZone, formatTimeInTimeZone } from "../src/lib/timezone"

const out = process.argv[2] || "plain-words-emails"
fs.mkdirSync(out, { recursive: true })

const studio: EmailBranding = { studioName: "balance", primaryColor: "#3f5b4f" }
const theme = resolveEmailTheme(studio)
const tz = "Europe/Dublin"
const classStart = new Date("2026-12-02T18:30:00Z")
const classEnd = new Date("2026-12-02T19:20:00Z")
const base = "https://www.thecurrent.app"

function write(name: string, html: string) {
  fs.writeFileSync(path.join(out, `${name}.html`), html)
}

// 1. Cancellation email (cancelled too late) ---------------------------------
for (const version of ["before", "after"] as const) {
  const dateStr =
    version === "before"
      ? formatDateInTimeZone(classStart, tz, { weekday: "long", month: "long", day: "numeric" })
      : formatFriendlyDate(classStart, tz)
  const timeStr = version === "before" ? formatTimeInTimeZone(classStart, tz, { hour12: true }) : formatFriendlyTime(classStart, tz)
  const notice =
    version === "before"
      ? "This cancellation is inside the studio's cancellation window, so no refund is available."
      : "This was cancelled too close to the class start, so there's no refund or credit back this time."
  write(
    `cancel-late-${version}`,
    renderEmailShell({
      branding: studio,
      title: version === "before" ? `Booking Cancelled: Reformer Flow - ${dateStr}` : `Booking cancelled: Reformer Flow on ${dateStr}`,
      contentHtml: [
        emailHeading("Your booking is cancelled", theme),
        emailParagraph("Hi Sarah,", theme),
        emailParagraph("We've cancelled this booking for you.", theme),
        emailDetails(
          [
            { label: "Date", value: dateStr },
            { label: "Time", value: timeStr },
            { label: "Teacher", value: "Aoife Byrne" },
            { label: "Location", value: "balance Clane" },
          ],
          theme,
          { title: "Reformer Flow", struck: true }
        ),
        emailNotice(notice, theme, "warning"),
        emailButton("Book another class", `${base}/balance/book`, theme),
        emailParagraph("We hope to see you again soon,", theme),
        emailParagraph("balance", theme),
      ].join(""),
    })
  )
}

// 2. Booking confirmation (dates) ---------------------------------------------
for (const version of ["before", "after"] as const) {
  const dateStr =
    version === "before"
      ? formatDateInTimeZone(classStart, tz, { weekday: "long", month: "long", day: "numeric" })
      : formatFriendlyDate(classStart, tz)
  const time =
    version === "before"
      ? `${formatTimeInTimeZone(classStart, tz, { hour12: true })} - ${formatTimeInTimeZone(classEnd, tz, { hour12: true })}`
      : `${formatFriendlyTime(classStart, tz)} - ${formatFriendlyTime(classEnd, tz)}`
  write(
    `booking-confirmation-${version}`,
    renderEmailShell({
      branding: studio,
      title: `You're booked: Reformer Flow`,
      contentHtml: [
        emailHeading("You're booked in", theme),
        emailParagraph("Hi Sarah,", theme),
        emailParagraph("Your spot is confirmed. Here are the details.", theme),
        emailDetails(
          [
            { label: "Date", value: dateStr },
            { label: "Time", value: time },
            { label: "Teacher", value: "Aoife Byrne" },
            { label: "Location", value: "balance Clane" },
          ],
          theme,
          { title: "Reformer Flow" }
        ),
        emailButton("View or manage booking", `${base}/balance/account`, theme),
        emailMuted("Can't make it? Cancel from your account so someone else can take the spot.", theme),
        emailParagraph("See you in class,", theme),
        emailParagraph("balance", theme),
      ].join(""),
    })
  )
}

// 3. Marketing automation with {bookingLink} typed into the text --------------
{
  const bookingLink = `${base}/balance/book?utm_source=automation&utm_medium=email`
  const formLink = `${base}/forms/7f1c2a9e-4b1d-4c55-9a51-3c0f2d6a8e11`
  const htmlBody = "<p>Hi {firstName},</p><p>We miss you! Your next class is waiting: {bookingLink}</p><p>See you soon,<br>balance</p>"
  const vars = { firstName: "Sarah", bookingLink, formLink, formTitle: "Health questionnaire" }
  // Before: the same copy with the address pasted in as text, and the old form fallback.
  const before = htmlBody.replace("{firstName}", "Sarah").replace("{bookingLink}", bookingLink.replace(/&/g, "&amp;")) +
    `<p><a href="${formLink}">Complete Health questionnaire</a></p>`
  const after = renderAutomationMessage({ channel: "EMAIL", subject: "We miss you", body: "", htmlBody, vars, optOutUrl: null }).htmlBody || ""
  write("automation-link-before", renderEmailShell({ branding: studio, title: "We miss you", contentHtml: before }))
  write("automation-link-after", renderEmailShell({ branding: studio, title: "We miss you", contentHtml: after }))
}

// 4. Team invite (owner/teacher accounts made from HQ) ------------------------
{
  const setupUrl = `${base}/setup-account?token=4f9a1c0d7e2b48b6a5c3d9e8f7a6b5c4d3e2f1a0b9c8d7e6`
  const platform = resolveEmailTheme(PLATFORM_EMAIL_BRANDING)
  const beforeText = `Hi Kelly,\n\nYou've been invited to join Current as a OWNER.\n\nPlease click the link below to set your password and access your account:\n\n${setupUrl}\n\nThis link will expire in 7 days.\n\nBest,\nThe Current Team`
  write("team-invite-before", renderEmailShell({ branding: PLATFORM_EMAIL_BRANDING, title: "Welcome to Current - Set Up Your Account", contentHtml: emailTextBlock(beforeText, platform) }))
  write(
    "team-invite-after",
    renderEmailShell({
      branding: PLATFORM_EMAIL_BRANDING,
      title: "Welcome to Current: set up your account",
      contentHtml: [
        emailParagraph("Hi Kelly,", platform),
        emailParagraph("You've been invited to join Current as a studio owner.", platform),
        emailButton("Set up your account", setupUrl, platform),
        emailMuted("The button works for 7 days.", platform),
        emailParagraph("Best,", platform),
        emailParagraph("The Current Team", platform),
      ].join(""),
    })
  )
}

// 5. A typed message from the studio with a web address in it -----------------
{
  const typed = `Hi Sarah,\n\nHere's our Christmas timetable: ${base}/balance/book?location=clane&utm_source=inbox\n\nThanks,\nKelly`
  const before = emailTextBlock(typed, theme)
  write("typed-message-before", renderEmailShell({ branding: studio, title: "Christmas timetable", contentHtml: before }))
  write("typed-message-after", renderEmailShell({ branding: studio, title: "Christmas timetable", contentHtml: linkifyEmailHtml(before, {}, theme.primary) }))
}

// 6. Payment failed (renewal paused) ------------------------------------------
for (const version of ["before", "after"] as const) {
  const reason =
    version === "before"
      ? "The permitted renewal attempts were unsuccessful, so automatic billing has been paused."
      : "We tried a few times but couldn't take the payment, so automatic renewal is paused for now."
  write(
    `payment-failed-${version}`,
    renderEmailShell({
      branding: studio,
      title: "Your payment didn't go through",
      contentHtml: [
        emailHeading("Your payment didn't go through", theme),
        emailParagraph("Hi Sarah,", theme),
        emailParagraph("We couldn't take your payment. It only takes a minute to fix.", theme),
        emailDetails([{ label: "Amount", value: version === "before" ? "€89.00" : "€89.00" }, { label: "Reason", value: reason }], theme),
        emailButton("Update payment method", `${base}/balance/account?tab=subscriptions`, theme),
        emailMuted("Once it's updated we'll try again, and your plan carries on as normal.", theme),
        emailParagraph("balance", theme),
      ].join(""),
    })
  )
}

console.log(`Rendered to ${out}`)
