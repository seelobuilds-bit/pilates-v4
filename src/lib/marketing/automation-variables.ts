// Which merge variables an automation can use, per trigger, and the renderer
// that fills them in. Kept free of server imports so the builder UI, the API
// validation and the job worker all share one source of truth.

export const AUTOMATION_TRIGGER_KEYS = [
  "WELCOME",
  "SIGNUP_NO_BOOKING",
  "SEGMENT_JOINED",
  "BOOKING_CONFIRMED",
  "BOOKING_CANCELLED",
  "CLASS_REMINDER",
  "CLASS_FOLLOWUP",
  "REVIEW_REQUEST",
  "CLIENT_INACTIVE",
  "BIRTHDAY",
  "MEMBERSHIP_EXPIRING",
  "CREDITS_LOW",
  "FILL_QUIET_CLASSES",
] as const

export type AutomationTriggerKey = (typeof AUTOMATION_TRIGGER_KEYS)[number]

// Filled in for every automation at send time.
const BASE_VARIABLES = ["firstName", "lastName", "studioName", "bookingLink"] as const

// Only meaningful when the automation is tied to one specific class booking.
const CLASS_VARIABLES = ["className", "date", "time", "locationName", "teacherName"] as const

// Older automations were written with these names; they still resolve.
const CLASS_VARIABLE_ALIASES = ["classDate", "classTime"] as const

const CLASS_LINKED_TRIGGERS: ReadonlySet<string> = new Set([
  "BOOKING_CONFIRMED",
  "BOOKING_CANCELLED",
  "CLASS_REMINDER",
  "CLASS_FOLLOWUP",
  "REVIEW_REQUEST",
])

// A review link needs a finished class with a teacher to review.
const REVIEW_LINK_TRIGGERS: ReadonlySet<string> = new Set(["CLASS_FOLLOWUP", "REVIEW_REQUEST"])

const TRIGGER_EXTRA_VARIABLES: Readonly<Record<string, readonly string[]>> = {
  CLIENT_INACTIVE: ["inactiveDays", "lastBookingDate"],
  BIRTHDAY: ["birthdayDate"],
  MEMBERSHIP_EXPIRING: ["membershipName", "expiryDate", "daysBeforeExpiry"],
  SIGNUP_NO_BOOKING: ["daysSinceSignup"],
  SEGMENT_JOINED: ["segmentName"],
  CREDITS_LOW: ["creditsLeft", "packName", "packExpiryDate"],
  // "Fill quiet classes": the class that has room, and a link that opens its booking straight away.
  FILL_QUIET_CLASSES: [
    "className",
    "classWeekday",
    "classDay",
    "date",
    "time",
    "locationName",
    "teacherName",
    "spotsLeft",
    "timesBooked",
    "classBookingLink",
  ],
}

// Resolvable but deliberately not advertised as chips (legacy names, form links).
const TRIGGER_HIDDEN_VARIABLES: Readonly<Record<string, readonly string[]>> = {
  CLIENT_INACTIVE: ["lastActivityDate"],
  MEMBERSHIP_EXPIRING: ["membershipType", "expiryTime"],
  FILL_QUIET_CLASSES: ["classDate", "classTime"],
}

const ALWAYS_HIDDEN_VARIABLES = ["formLink", "formTitle"] as const

// Each person's own refer a friend link: fills in on every trigger, but is offered by its own
// "Insert personal link" button (only while refer a friend is on for members), not as a chip.
// Same name as the campaign placeholder (REFERRAL_LINK_VARIABLE_KEY in campaign-template.ts).
export const AUTOMATION_REFERRAL_LINK_KEY = "referralLink"

const URL_VARIABLES: ReadonlySet<string> = new Set([
  "bookingLink",
  "reviewLink",
  "formLink",
  "classBookingLink",
  AUTOMATION_REFERRAL_LINK_KEY,
])

/** Every variable name the automation system knows about, on any trigger. */
export const ALL_AUTOMATION_VARIABLE_KEYS: ReadonlySet<string> = new Set<string>([
  ...BASE_VARIABLES,
  ...CLASS_VARIABLES,
  ...CLASS_VARIABLE_ALIASES,
  "reviewLink",
  ...ALWAYS_HIDDEN_VARIABLES,
  AUTOMATION_REFERRAL_LINK_KEY,
  ...Object.values(TRIGGER_EXTRA_VARIABLES).flat(),
  ...Object.values(TRIGGER_HIDDEN_VARIABLES).flat(),
])

/** Variables offered as chips in the builder for this trigger, in display order. */
export function getAutomationVariableKeys(trigger: string): string[] {
  const keys: string[] = [...BASE_VARIABLES]
  if (CLASS_LINKED_TRIGGERS.has(trigger)) keys.push(...CLASS_VARIABLES)
  if (REVIEW_LINK_TRIGGERS.has(trigger)) keys.push("reviewLink")
  keys.push(...(TRIGGER_EXTRA_VARIABLES[trigger] || []))
  return keys
}

/** Everything that will actually fill in for this trigger, including unadvertised names. */
export function getSupportedAutomationVariableKeys(trigger: string): Set<string> {
  const keys = new Set<string>(getAutomationVariableKeys(trigger))
  if (CLASS_LINKED_TRIGGERS.has(trigger)) CLASS_VARIABLE_ALIASES.forEach((key) => keys.add(key))
  ;(TRIGGER_HIDDEN_VARIABLES[trigger] || []).forEach((key) => keys.add(key))
  ALWAYS_HIDDEN_VARIABLES.forEach((key) => keys.add(key))
  keys.add(AUTOMATION_REFERRAL_LINK_KEY)
  return keys
}

export function toAutomationVariableToken(key: string) {
  return `{${key}}`
}

/** `{firstName}`-style tokens for the composer's variable chips. */
export function getAutomationVariableTokens(trigger: string): string[] {
  return getAutomationVariableKeys(trigger).map(toAutomationVariableToken)
}

/** Tokens that resolve to a link, offered under a Button block's URL field. */
export function getAutomationUrlVariableTokens(trigger: string): string[] {
  return getAutomationVariableKeys(trigger)
    .filter((key) => URL_VARIABLES.has(key))
    .map(toAutomationVariableToken)
}

function variablePattern() {
  return /\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}|\{([a-zA-Z][a-zA-Z0-9]*)\}/g
}

/** Known automation variables used in the given texts that this trigger cannot fill in. */
export function findUnsupportedAutomationVariables(
  trigger: string,
  texts: ReadonlyArray<string | null | undefined>
): string[] {
  const supported = getSupportedAutomationVariableKeys(trigger)
  const unsupported = new Set<string>()
  for (const text of texts) {
    if (!text) continue
    for (const match of text.matchAll(variablePattern())) {
      const key = match[1] || match[2]
      if (key && ALL_AUTOMATION_VARIABLE_KEYS.has(key) && !supported.has(key)) {
        unsupported.add(key)
      }
    }
  }
  return [...unsupported]
}

export function describeUnsupportedAutomationVariables(keys: readonly string[]) {
  if (keys.length === 0) return ""
  const tokens = keys.map(toAutomationVariableToken)
  const list = tokens.length === 1 ? tokens[0] : `${tokens.slice(0, -1).join(", ")} and ${tokens[tokens.length - 1]}`
  return `${list} can't be filled in for this trigger. Remove ${tokens.length === 1 ? "it" : "them"} to save.`
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/**
 * Fill in an automation subject/body. Accepts both `{name}` (what the builder
 * inserts) and `{{name}}` (the original syntax). A known variable with no value
 * renders as nothing; braces that are not a variable (CSS, JSON) are left alone.
 */
export function renderAutomationTemplate(
  template: string,
  vars: Readonly<Record<string, string | null | undefined>>,
  options: { escapeHtml?: boolean } = {}
) {
  return template.replace(variablePattern(), (token, doubleBraceKey?: string, singleBraceKey?: string) => {
    const key = doubleBraceKey || singleBraceKey || ""
    const hasValue = Object.prototype.hasOwnProperty.call(vars, key) && vars[key] != null
    if (!hasValue) {
      return ALL_AUTOMATION_VARIABLE_KEYS.has(key) ? "" : token
    }
    const value = String(vars[key])
    return options.escapeHtml ? escapeHtml(value) : value
  })
}

/** Quick-start presets for the builder. "Class reminder" only makes sense with a booked class. */
export type AutomationPresetKey = "announcement" | "winBack" | "classReminder" | "promotion" | "newsletter"

export function getAutomationPresetKeys(trigger: string): AutomationPresetKey[] {
  const presets: AutomationPresetKey[] = ["announcement", "winBack", "promotion", "newsletter"]
  return CLASS_LINKED_TRIGGERS.has(trigger) ? [...presets, "classReminder"] : presets
}

/** Server and client share this: the trigger exists, has what it needs, and only uses variables it can fill in. */
export function getAutomationTriggerValidationError(input: {
  trigger: string
  segmentCount: number
  steps: ReadonlyArray<{
    subject?: string | null
    body?: string | null
    htmlBody?: string | null
    variantB?: { subject?: string | null; body?: string | null; htmlBody?: string | null } | null
  }>
}): string | null {
  if (!(AUTOMATION_TRIGGER_KEYS as readonly string[]).includes(input.trigger)) {
    return "Unknown automation trigger"
  }
  if (input.trigger === "SEGMENT_JOINED" && input.segmentCount === 0) {
    return "Choose at least one segment for the \u201cJoins a Segment\u201d trigger."
  }
  for (const [index, step] of input.steps.entries()) {
    const unsupported = findUnsupportedAutomationVariables(input.trigger, [
      step.subject,
      step.body,
      step.htmlBody,
      step.variantB?.subject,
      step.variantB?.body,
      step.variantB?.htmlBody,
    ])
    if (unsupported.length > 0) {
      return `Step ${index + 1}: ${describeUnsupportedAutomationVariables(unsupported)}`
    }
  }
  return null
}
