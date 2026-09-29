// The everyday (non-marketing) emails a studio can edit under Settings, Email
// Templates. One list, used by the settings screen, new-studio setup and the
// sender, so a change only has to be made once.
//
// Defaults are stored as CONTENT ONLY. The studio's logo, colours, footer and
// card are added around them at send time (see email-layout.ts), so a studio
// that changes its branding gets it on every email without touching a template.
// A studio that pastes in a complete HTML document of its own is sent as written.

import type { SystemEmailType } from "@prisma/client"
import {
  emailButton,
  emailDetails,
  emailHeading,
  emailMuted,
  emailNotice,
  emailParagraph,
  emailParagraphHtml,
  resolveEmailTheme,
  type ResolvedEmailTheme,
} from "@/lib/email-layout"
import {
  EARLIER_BRANDED_EMAIL_TEMPLATES,
  LEGACY_STUDIO_SETUP_EMAIL_TEMPLATES,
  LEGACY_SYSTEM_EMAIL_TEMPLATES,
} from "@/lib/system-email-templates-legacy"

export type SystemEmailTemplateDefinition = {
  type: SystemEmailType
  name: string
  subject: string
  body: string
  htmlBody: string
  variables: string[]
}

// The studio colour is only known at send time, so buttons and accents carry
// the {{primaryColor}} variable instead of a fixed colour.
const t: ResolvedEmailTheme = { ...resolveEmailTheme(null), primary: "{{primaryColor}}" }

const hi = emailParagraph("Hi {{firstName}},", t)
const signOff = emailParagraph("{{studioName}}", t)

const classRows = (options: { teacher?: boolean } = {}) => [
  { label: "Date", value: "{{date}}" },
  { label: "Time", value: "{{time}}" },
  { label: "Location", value: "{{locationName}}" },
  ...(options.teacher === false ? [] : [{ label: "Teacher", value: "{{teacherName}}" }]),
]

export const DEFAULT_SYSTEM_EMAIL_TEMPLATES: SystemEmailTemplateDefinition[] = [
  {
    type: "BOOKING_CONFIRMATION",
    name: "Booking Confirmation",
    subject: "You're booked: {{className}} on {{date}}",
    body: `Hi {{firstName}},

You're booked in.

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}
Teacher: {{teacherName}}

View or manage your booking: {{manageUrl}}

See you in class,
{{studioName}}`,
    htmlBody: [
      emailHeading("You're booked in", t),
      hi,
      emailParagraph("Your spot is confirmed. Here are the details.", t),
      emailDetails(classRows(), t, { title: "{{className}}" }),
      emailButton("View or manage booking", "{{manageUrl}}", t),
      emailMuted("Can't make it? Cancel from your account so someone else can take the spot.", t),
      emailParagraph("See you in class,", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "className", "date", "time", "locationName", "locationAddress", "teacherName", "studioName", "manageUrl"],
  },
  {
    type: "WAITLIST_NOTIFICATION",
    name: "Waitlist Spot Available",
    subject: "Spot available: {{className}} on {{date}}",
    body: `Hi {{firstName}},

A spot has opened up in a class you were waiting for.

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}
Teacher: {{teacherName}}

Claim your spot: {{claimUrl}}

You were number {{position}} on the waitlist. Everyone on it has been told, and the spot goes to whoever claims it first.

If the class is full by the time you open the link, you stay on the waitlist for the next opening.

{{studioName}}`,
    htmlBody: [
      emailHeading("A spot just opened", t),
      hi,
      emailParagraph("A spot is now free in the class you were waiting for.", t),
      emailDetails(classRows(), t, { title: "{{className}}" }),
      emailButton("Claim my spot", "{{claimUrl}}", t),
      emailNotice("You were number {{position}} on the waitlist. Everyone on it has been told, and the spot goes to whoever claims it first.", t, "warning"),
      emailMuted("If the class is full by the time you open the link, you stay on the waitlist for the next opening.", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "className", "date", "time", "locationName", "teacherName", "claimUrl", "position", "studioName"],
  },
  {
    type: "WAITLIST_CONFIRMED",
    name: "Waitlist Spot Claimed",
    subject: "You got the spot: {{className}} on {{date}}",
    body: `Hi {{firstName}},

You claimed your spot from the waitlist.

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}
Teacher: {{teacherName}}

See you in class,
{{studioName}}`,
    htmlBody: [
      emailHeading("You got the spot", t),
      hi,
      emailParagraph("You claimed your place from the waitlist. You're booked in.", t),
      emailDetails(classRows(), t, { title: "{{className}}" }),
      emailParagraph("See you in class,", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "className", "date", "time", "locationName", "teacherName", "studioName"],
  },
  {
    type: "CLASS_CANCELLED_BY_STUDIO",
    name: "Class Cancelled (by Studio)",
    subject: "Class cancelled: {{className}} on {{date}}",
    body: `Hi {{firstName}},

We're sorry, this class has been cancelled.

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}

{{cancellationReason}}

If you used a class credit or paid for this class, a class credit has been returned to your account.

{{studioName}}`,
    htmlBody: [
      emailHeading("This class has been cancelled", t),
      hi,
      emailParagraph("We're sorry, we've had to cancel this class.", t),
      emailDetails(classRows({ teacher: false }), t, { title: "{{className}}", struck: true }),
      emailMuted("{{cancellationReason}}", t),
      emailNotice("If you used a class credit or paid for this class, a class credit has been returned to your account.", t, "success"),
      emailButton("Book another class", "{{bookingUrl}}", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "className", "date", "time", "locationName", "cancellationReason", "bookingUrl", "studioName"],
  },
  {
    type: "CLASS_CANCELLED_BY_CLIENT",
    name: "Booking Cancellation Confirmation",
    subject: "Booking cancelled: {{className}} on {{date}}",
    body: `Hi {{firstName}},

Your booking has been cancelled.

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}

{{refundMessage}}

We hope to see you in another class soon.

{{studioName}}`,
    htmlBody: [
      emailHeading("Your booking is cancelled", t),
      hi,
      emailParagraph("We've cancelled this booking for you.", t),
      emailDetails(classRows(), t, { title: "{{className}}", struck: true }),
      emailParagraph("{{refundMessage}}", t),
      emailButton("Book another class", "{{bookingUrl}}", t),
      emailParagraph("We hope to see you again soon,", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "className", "date", "time", "locationName", "teacherName", "refundMessage", "bookingUrl", "studioName"],
  },
  {
    type: "PAYMENT_SUCCESS",
    name: "Payment Successful",
    subject: "Payment received: {{amount}}",
    body: `Hi {{firstName}},

Thank you. Your payment went through.

Amount: {{amount}}
Date: {{date}}
For: {{description}}

Receipt: {{receiptUrl}}

{{studioName}}`,
    htmlBody: [
      emailHeading("Payment received", t),
      hi,
      emailParagraph("Thank you. Your payment went through.", t),
      emailDetails([{ label: "Amount", value: "{{amount}}" }, { label: "Date", value: "{{date}}" }, { label: "For", value: "{{description}}" }], t),
      emailButton("View receipt", "{{receiptUrl}}", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "amount", "date", "description", "receiptUrl", "studioName"],
  },
  {
    type: "PAYMENT_FAILED",
    name: "Payment Failed",
    subject: "Your payment didn't go through",
    body: `Hi {{firstName}},

We couldn't take your payment.

Amount: {{amount}}
Reason: {{failureReason}}

Please update your payment method to keep your plan going: {{updatePaymentUrl}}

{{studioName}}`,
    htmlBody: [
      emailHeading("Your payment didn't go through", t),
      hi,
      emailParagraph("We couldn't take your payment. It only takes a minute to fix.", t),
      emailDetails([{ label: "Amount", value: "{{amount}}" }, { label: "Reason", value: "{{failureReason}}" }], t),
      emailButton("Update payment method", "{{updatePaymentUrl}}", t),
      emailMuted("Once it's updated we'll try again, and your plan carries on as normal.", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "amount", "failureReason", "updatePaymentUrl", "studioName"],
  },
  {
    type: "PAYMENT_REFUND",
    name: "Refund Processed",
    subject: "Refund on its way: {{amount}}",
    body: `Hi {{firstName}},

Your refund has been processed.

Refund amount: {{amount}}
Original payment: {{originalDescription}}
Date: {{date}}
Reason: {{refundReason}}

It should reach your account within 5 to 10 working days, depending on your bank.

{{studioName}}`,
    htmlBody: [
      emailHeading("Your refund is on its way", t),
      hi,
      emailParagraph("We've processed your refund.", t),
      emailDetails(
        [
          { label: "Refund amount", value: "{{amount}}" },
          { label: "Original payment", value: "{{originalDescription}}" },
          { label: "Date", value: "{{date}}" },
          { label: "Reason", value: "{{refundReason}}" },
        ],
        t
      ),
      emailMuted("It should reach your account within 5 to 10 working days, depending on your bank.", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "amount", "originalDescription", "date", "refundReason", "studioName"],
  },
  {
    type: "PASSWORD_RESET",
    name: "Password Reset",
    subject: "Reset your password - {{studioName}}",
    body: `Hi {{firstName}},

We got a request to reset your password.

Reset it here: {{resetLink}}

This link works for 1 hour. If you didn't ask for this, you can ignore this email.

{{studioName}}`,
    htmlBody: [
      emailHeading("Reset your password", t),
      hi,
      emailParagraph("We got a request to reset the password for your {{studioName}} account.", t),
      emailButton("Reset password", "{{resetLink}}", t),
      emailMuted("This link works for 1 hour. If you didn't ask for this, you can ignore this email.", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "resetLink", "studioName"],
  },
  {
    type: "TEACHER_INVITE",
    name: "Teacher Invitation",
    subject: "You're invited to teach at {{studioName}}",
    body: `Hi {{firstName}},

You've been invited to join {{studioName}} as a teacher.

Set up your account here: {{inviteLink}}

Once you're in you can see your class schedule, track your bookings and message your clients.

Welcome to the team,
{{studioName}}`,
    htmlBody: [
      emailHeading("Welcome to the team", t),
      hi,
      emailParagraphHtml("You've been invited to join <strong>{{studioName}}</strong> as a teacher.", t),
      emailButton("Set up your account", "{{inviteLink}}", t),
      emailMuted("Once you're in you can see your class schedule, track your bookings and message your clients.", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "studioName", "inviteLink"],
  },
  {
    type: "CLIENT_WELCOME",
    name: "Client Welcome",
    subject: "Welcome to {{studioName}}",
    body: `Hi {{firstName}},

Welcome to {{studioName}}. We're so glad you're here.

Your account is ready. Book your first class: {{bookingUrl}}

See you in the studio,
{{studioName}}`,
    htmlBody: [
      emailHeading("Welcome to {{studioName}}", t),
      hi,
      emailParagraph("We're so glad you're here. Your account is ready, so you can book classes, see your bookings and manage your details any time.", t),
      emailButton("Book your first class", "{{bookingUrl}}", t),
      emailParagraph("See you in the studio,", t),
      signOff,
    ].join(""),
    variables: ["firstName", "lastName", "studioName", "bookingUrl"],
  },
]

const DEFAULTS_BY_TYPE = new Map(DEFAULT_SYSTEM_EMAIL_TEMPLATES.map((template) => [template.type as string, template]))

export function getDefaultSystemEmailTemplate(type: string) {
  return DEFAULTS_BY_TYPE.get(type) || null
}

const normalise = (value: string | null | undefined) => (value || "").replace(/\s+/g, " ").trim()

const LEGACY_BY_TYPE = new Map<string, Array<{ subject: string; body: string; htmlBody: string }>>()
for (const legacy of [...LEGACY_SYSTEM_EMAIL_TEMPLATES, ...LEGACY_STUDIO_SETUP_EMAIL_TEMPLATES, ...EARLIER_BRANDED_EMAIL_TEMPLATES]) {
  const list = LEGACY_BY_TYPE.get(legacy.type) || []
  list.push({ subject: normalise(legacy.subject), body: normalise(legacy.body), htmlBody: normalise(legacy.htmlBody) })
  LEGACY_BY_TYPE.set(legacy.type, list)
}

/**
 * True when the stored design is one of the original defaults, untouched. Only
 * then is it safe to swap in the new look: anything a studio has edited, even by
 * a word, is theirs and is left alone.
 */
export function isUntouchedLegacySystemEmailHtml(type: string, htmlBody: string | null | undefined) {
  const candidate = normalise(htmlBody)
  if (!candidate) return true
  return (LEGACY_BY_TYPE.get(type) || []).some((legacy) => legacy.htmlBody === candidate)
}

/**
 * What to send (and show) for a stored template. Wording a studio changed is
 * kept field by field; only fields still equal to an original default move to
 * the new default.
 */
export function upgradeLegacySystemEmailTemplate<T extends { type: string; subject: string; body: string; htmlBody: string }>(
  stored: T
): { template: T; changed: boolean } {
  const next = getDefaultSystemEmailTemplate(stored.type)
  if (!next || !isUntouchedLegacySystemEmailHtml(stored.type, stored.htmlBody)) {
    return { template: stored, changed: false }
  }
  const legacy = LEGACY_BY_TYPE.get(stored.type) || []
  const subjectUntouched = legacy.some((entry) => entry.subject === normalise(stored.subject))
  const bodyUntouched = legacy.some((entry) => entry.body === normalise(stored.body))
  return {
    template: {
      ...stored,
      htmlBody: next.htmlBody,
      subject: subjectUntouched ? next.subject : stored.subject,
      body: bodyUntouched ? next.body : stored.body,
    },
    changed: true,
  }
}
