import type { SystemSmsType } from "@prisma/client"
import { getDatePartsInTimeZone } from "../timezone"

// Default wording for the automatic texts, the studio-editable SMS templates they come from,
// and how a text is measured. Kept free of database access so it can be tested on its own.

export type AutomaticTextTemplateType = Extract<
  SystemSmsType,
  "BOOKING_CONFIRMATION" | "CLASS_REMINDER_24HR" | "WAITLIST_NOTIFICATION" | "CLASS_CANCELLED"
>

type TextTemplateDefinition = {
  type: AutomaticTextTemplateType
  name: string
  body: string
  variables: string[]
  /** Wording the app used to create; a template still word-for-word like this was never edited. */
  legacyBodies: string[]
}

// CLASS_REMINDER_24HR is the enum value the reminder has always used. The number of hours
// is a setting (texts.reminderHoursBefore), so the name on screen is just "Class reminder".
export const TEXT_TEMPLATE_DEFINITIONS: readonly TextTemplateDefinition[] = [
  {
    type: "BOOKING_CONFIRMATION",
    name: "Booking confirmation",
    body: "Hi {{firstName}}, you are booked into {{className}} on {{date}} at {{time}}, {{locationName}}. See you there! - {{studioName}}",
    variables: ["firstName", "className", "date", "time", "locationName", "teacherName", "studioName"],
    legacyBodies: [
      "Hi {{firstName}}! Your {{className}} class is booked for {{date}} at {{time}}. See you at {{locationName}}! - {{studioName}}",
      "Booking confirmed! {{className}} on {{date}} at {{time}}. See you there! - {{studioName}}",
    ],
  },
  {
    type: "CLASS_REMINDER_24HR",
    name: "Class reminder",
    // Points to the link rather than inviting a reply: a text reply of "Cancel" is an opt-out
    // keyword for Twilio and would stop every text to that customer, not cancel the booking.
    body: "Hi {{firstName}}, see you {{day}} at {{time}} for {{className}}, {{locationName}}. Can't make it? Cancel online: {{manageUrl}} - {{studioName}}",
    variables: ["firstName", "className", "day", "date", "time", "locationName", "teacherName", "manageUrl", "studioName"],
    legacyBodies: [
      "Hi {{firstName}}, a reminder: {{className}} is {{day}} at {{time}}, {{locationName}}. Can't make it? Please cancel so someone else can come. - {{studioName}}",
    ],
  },
  {
    type: "WAITLIST_NOTIFICATION",
    name: "Waitlist place available",
    body: "{{firstName}}, a place opened in {{className}}, {{date}} {{time}}. First to book gets it: {{claimUrl}} - {{studioName}}",
    variables: ["firstName", "className", "date", "time", "locationName", "claimUrl", "studioName"],
    legacyBodies: [
      "{{firstName}}, a spot opened in {{className}} on {{date}}! Claim it now: {{claimUrl}} (expires in 2hrs) - {{studioName}}",
      "{{studioName}}: A spot opened in {{className}} on {{date}}! Claim it within 2 hours: {{claimUrl}}",
    ],
  },
  {
    type: "CLASS_CANCELLED",
    name: "Class cancelled",
    body: "Hi {{firstName}}, sorry, {{className}} on {{date}} at {{time}} has been cancelled. You can see the details in your account. - {{studioName}}",
    variables: ["firstName", "className", "date", "time", "locationName", "studioName"],
    legacyBodies: [
      "Hi {{firstName}}, sorry, {{className}} on {{date}} at {{time}} has been cancelled. Your email has the details. - {{studioName}}",
      "Hi {{firstName}}, your {{className}} on {{date}} at {{time}} has been cancelled. We apologize for any inconvenience. - {{studioName}}",
      "{{studioName}}: Your {{className}} class on {{date}} has been cancelled. We apologize for the inconvenience.",
    ],
  },
]

// Built-in wording for one text that covers several classes (a multi-class checkout, or a
// studio cancelling a run of classes). The studio's own template covers the single-class case.
export const GROUPED_TEXT_WORDING = {
  BOOKING_CONFIRMATION:
    "Hi {{firstName}}, you are booked into {{count}} classes, starting with {{className}} on {{date}} at {{time}}, {{locationName}}. See you there! - {{studioName}}",
  CLASS_CANCELLED:
    "Hi {{firstName}}, sorry, {{count}} of your classes have been cancelled, starting with {{className}} on {{date}} at {{time}}. You can see the details in your account. - {{studioName}}",
} as const

export const TEXT_TEST_WORDING = "Test text from Current for {{studioName}}. If this arrived, the studio's texts are working."

export function getTextTemplateDefinition(type: SystemSmsType) {
  return TEXT_TEMPLATE_DEFINITIONS.find((definition) => definition.type === type) || null
}

/** The wording to use: the studio's own, unless it is still an old default the app wrote. */
export function resolveTextTemplateBody(type: AutomaticTextTemplateType, storedBody: string | null | undefined) {
  const definition = getTextTemplateDefinition(type)
  const stored = storedBody?.trim() || ""
  if (!definition) return stored
  if (!stored || definition.legacyBodies.includes(stored)) return definition.body
  return stored
}

export function isLegacyTextTemplateBody(type: SystemSmsType, body: string) {
  return Boolean(getTextTemplateDefinition(type)?.legacyBodies.includes(body.trim()))
}

export type TextTemplateVariables = Record<string, string | number | null | undefined>

export function renderTextTemplate(template: string, variables: TextTemplateVariables) {
  const rendered = template.replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (_match, name: string) => {
    const value = variables[name]
    return value === null || value === undefined ? "" : String(value)
  })
  // An empty value must not leave "at 6pm, . See you" behind.
  return rendered
    .replace(/[ \t]+([,.!?])/g, "$1")
    .replace(/,\s*([.!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ *\n */g, "\n")
    .trim()
}

// Typed punctuation and Irish fadas would switch a whole text to the expensive character set
// (70 characters a part instead of 160), so they are sent as their plain equivalents.
const PLAIN_EQUIVALENTS: Record<string, string> = {
  "\u2018": "'", "\u2019": "'", "\u201A": "'", "\u201B": "'", "\u2032": "'", "\u201C": '"', "\u201D": '"', "\u201E": '"',
  "\u2033": '"', "\u2013": "-", "\u2014": "-", "\u2212": "-", "\u2026": "...", "\u00A0": " ", "\u2009": " ", "\u202F": " ",
  "\u00E1": "a", "\u00ED": "i", "\u00F3": "o", "\u00FA": "u", "\u00C1": "A", "\u00CD": "I", "\u00D3": "O", "\u00DA": "U",
  "\u00E2": "a", "\u00EA": "e", "\u00EE": "i", "\u00F4": "o", "\u00FB": "u", "\u00EB": "e", "\u00EF": "i", "\u00E7": "c",
}

export function toPlainTextCharacters(text: string) {
  return text.replace(/[\u2018\u2019\u201A\u201B\u2032\u201C\u201D\u201E\u2033\u2013\u2014\u2212\u2026\u00A0\u2009\u202F\u00E1\u00ED\u00F3\u00FA\u00C1\u00CD\u00D3\u00DA\u00E2\u00EA\u00EE\u00F4\u00FB\u00EB\u00EF\u00E7]/g, (char) => PLAIN_EQUIVALENTS[char] ?? char)
}

const GSM_BASIC = new Set(
  Array.from("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà")
)
const GSM_EXTENDED = new Set(Array.from("^{}\\[~]|€\f"))

/** How many characters a text has and how many parts Twilio will bill it as. */
export function measureText(text: string) {
  const characters = Array.from(text)
  const gsm = characters.every((char) => GSM_BASIC.has(char) || GSM_EXTENDED.has(char))
  if (gsm) {
    const length = characters.reduce((total, char) => total + (GSM_EXTENDED.has(char) ? 2 : 1), 0)
    return { length, limit: 160, parts: length === 0 ? 0 : length <= 160 ? 1 : Math.ceil(length / 153), plainCharacters: true }
  }
  const length = text.length // UTF-16 code units, which is how the other character set is counted
  return { length, limit: 70, parts: length <= 70 ? 1 : Math.ceil(length / 67), plainCharacters: false }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "Tue 30 Sep" in the class's own time zone. */
export function textDateLabel(date: Date, timeZone: string) {
  const parts = getDatePartsInTimeZone(date, timeZone)
  const [, month, day] = parts.date.split("-").map(Number)
  return `${parts.weekdayShort} ${day} ${MONTHS[month - 1]}`
}

/** "6:30pm", or "6pm" on the hour. */
export function textTimeLabel(date: Date, timeZone: string) {
  const [hours, minutes] = getDatePartsInTimeZone(date, timeZone).time.split(":").map(Number)
  const suffix = hours >= 12 ? "pm" : "am"
  const hour12 = hours % 12 === 0 ? 12 : hours % 12
  return minutes === 0 ? `${hour12}${suffix}` : `${hour12}:${String(minutes).padStart(2, "0")}${suffix}`
}

/** "today", "tomorrow" or "on Tue 30 Sep", for "Reformer Flow is tomorrow at 6:30pm". */
export function textDayLabel(date: Date, timeZone: string, now: Date) {
  const target = getDatePartsInTimeZone(date, timeZone).date
  const today = getDatePartsInTimeZone(now, timeZone).date
  const tomorrow = getDatePartsInTimeZone(new Date(now.getTime() + 24 * 60 * 60 * 1000), timeZone).date
  if (target === today) return "today"
  if (target === tomorrow) return "tomorrow"
  return `on ${textDateLabel(date, timeZone)}`
}

/** Links read shorter without "https://" when the address starts with www. */
export function textLink(url: string) {
  return url.replace(/^https:\/\/(www\.)/i, "$1")
}

/** The last line of every marketing text. */
export function marketingTextFooter(params: { senderKind: "number" | "name"; wording: string; optOutLink: string | null }) {
  if (params.senderKind === "name") {
    // Nobody can reply to a sender name, so replying STOP can't work: give a link instead.
    return params.optOutLink ? `Opt out: ${textLink(params.optOutLink)}` : ""
  }
  return params.wording.trim() || "Reply STOP to opt out"
}

export function appendTextFooter(body: string, footer: string) {
  const trimmed = body.trim()
  if (!footer || trimmed.endsWith(footer)) return trimmed
  return `${trimmed}\n${footer}`
}
