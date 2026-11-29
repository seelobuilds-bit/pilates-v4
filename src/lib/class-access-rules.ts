// "Who can book and how" switches on a class type (balance push, 29 Nov 2026). Stored in
// ClassType.bookingFlowConfig under "access", next to the event ticks (no database change). A class
// with nothing here behaves exactly as it always has: both switches are off unless a studio turns
// one on for that class.
// - noIntroOffer: the welcome (intro) offer can't be bought with this class. Applied where every
//   page, app and payment route already works out a class's options (booking-flow-config.ts), after
//   location prices, so it holds at every location.
// - newCustomersOnly: only people who have never booked with the studio can book it (cancelled
//   bookings don't count), the same test as "new customers only" on offers, codes and the welcome
//   offer. Checked before any payment (class-access-check.ts); staff can still add anyone.

export type ClassAccessRules = {
  noIntroOffer: boolean
  newCustomersOnly: boolean
}

export type StoredClassAccessRules = { noIntroOffer?: true; newCustomersOnly?: true }

export const NO_CLASS_ACCESS_RULES: ClassAccessRules = { noIntroOffer: false, newCustomersOnly: false }

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      return asRecord(JSON.parse(value))
    } catch {
      return null
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** The "access" block itself. Anything missing or invalid means "no rule". */
export function parseClassAccessRules(value: unknown): ClassAccessRules {
  const record = asRecord(value)
  if (!record) return { ...NO_CLASS_ACCESS_RULES }
  return { noIntroOffer: record.noIntroOffer === true, newCustomersOnly: record.newCustomersOnly === true }
}

/** Reads the switches from a class type's whole bookingFlowConfig. */
export function classAccessRulesFromConfig(bookingFlowConfig: unknown): ClassAccessRules {
  return parseClassAccessRules(asRecord(bookingFlowConfig)?.access)
}

export function hasClassAccessRules(rules: ClassAccessRules) {
  return rules.noIntroOffer || rules.newCustomersOnly
}

/** The value stored on the class type: only the switches that are on, or null when none is. */
export function serializeClassAccessRules(rules: ClassAccessRules): StoredClassAccessRules | null {
  if (!hasClassAccessRules(rules)) return null
  return {
    ...(rules.noIntroOffer ? { noIntroOffer: true as const } : {}),
    ...(rules.newCustomersOnly ? { newCustomersOnly: true as const } : {}),
  }
}

export const CLASS_NEW_CUSTOMERS_ONLY_CODE = "CLASS_NEW_CUSTOMERS_ONLY"

/** Shown to a returning customer who tries to book a new-customers-only class. */
export function newCustomersOnlyMessage(className?: string | null) {
  const name = className?.trim()
  return `${name ? `${name} is` : "This class is"} for new customers only, so it can't be booked once you've been to a class with us. Please choose another class.`
}

export const NEW_CUSTOMERS_ONLY_LABEL = "New customers only"

/** Shown above the options when someone picks a new-customers-only class on the booking page. */
export const NEW_CUSTOMERS_ONLY_NOTICE = "New customers only: this class can be booked before your first class with us."
