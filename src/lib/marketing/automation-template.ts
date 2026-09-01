import type { MarketingEmailPresetKey } from "@/lib/marketing-message-preview"

export type AutomationTemplateTrigger =
  | "REVIEW_REQUEST"
  | "WELCOME"
  | "BOOKING_CONFIRMED"
  | "BOOKING_CANCELLED"
  | "CLASS_REMINDER"
  | "CLASS_FOLLOWUP"
  | "CLIENT_INACTIVE"
  | "BIRTHDAY"
  | "MEMBERSHIP_EXPIRING"

const COMMON_VARIABLES = [
  "{{firstName}}",
  "{{lastName}}",
  "{{studioName}}",
  "{{bookingLink}}",
] as const

const BOOKING_VARIABLES = [
  "{{className}}",
  "{{date}}",
  "{{time}}",
  "{{locationName}}",
  "{{teacherName}}",
] as const

const TRIGGER_VARIABLES: Record<AutomationTemplateTrigger, readonly string[]> = {
  REVIEW_REQUEST: [...BOOKING_VARIABLES, "{{reviewLink}}"],
  WELCOME: [],
  BOOKING_CONFIRMED: BOOKING_VARIABLES,
  BOOKING_CANCELLED: BOOKING_VARIABLES,
  CLASS_REMINDER: BOOKING_VARIABLES,
  CLASS_FOLLOWUP: BOOKING_VARIABLES,
  CLIENT_INACTIVE: ["{{inactiveDays}}", "{{lastActivityDate}}", "{{lastBookingDate}}"],
  BIRTHDAY: ["{{birthdayDate}}"],
  MEMBERSHIP_EXPIRING: [
    "{{membershipName}}",
    "{{membershipType}}",
    "{{expiryDate}}",
    "{{expiryTime}}",
    "{{daysBeforeExpiry}}",
  ],
}

const TRIGGER_PRESETS: Record<AutomationTemplateTrigger, readonly MarketingEmailPresetKey[]> = {
  REVIEW_REQUEST: ["announcement", "newsletter"],
  WELCOME: ["announcement", "newsletter"],
  BOOKING_CONFIRMED: ["classReminder", "announcement"],
  BOOKING_CANCELLED: ["classReminder", "announcement"],
  CLASS_REMINDER: ["classReminder", "announcement"],
  CLASS_FOLLOWUP: ["announcement", "newsletter"],
  CLIENT_INACTIVE: ["winBack", "announcement"],
  BIRTHDAY: ["announcement", "newsletter"],
  MEMBERSHIP_EXPIRING: ["announcement", "promotion"],
}

export function getAutomationComposerVariables(
  trigger: AutomationTemplateTrigger,
  options: { includeFormVariables?: boolean } = {}
) {
  return [
    ...COMMON_VARIABLES,
    ...TRIGGER_VARIABLES[trigger],
    ...(options.includeFormVariables ? ["{{formTitle}}", "{{formLink}}"] : []),
  ]
}

export function getAutomationComposerUrlVariables(
  trigger: AutomationTemplateTrigger,
  options: { includeFormVariables?: boolean } = {}
) {
  return [
    "{{bookingLink}}",
    ...(trigger === "REVIEW_REQUEST" ? ["{{reviewLink}}"] : []),
    ...(options.includeFormVariables ? ["{{formLink}}"] : []),
  ]
}

export function getAutomationComposerPresets(trigger: AutomationTemplateTrigger) {
  return TRIGGER_PRESETS[trigger]
}

export function renderAutomationTemplate(
  template: string,
  variables: Readonly<Record<string, string | null | undefined>>
) {
  return template.replace(
    /\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}|\{([a-zA-Z][a-zA-Z0-9]*)\}/g,
    (_token, doubleBraceKey: string | undefined, singleBraceKey: string | undefined) =>
      variables[doubleBraceKey || singleBraceKey || ""] ?? ""
  )
}
