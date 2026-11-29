// "Available locations" on a class type (Classes > class > Available locations), 29 Nov 2026.
// Stored in ClassType.bookingFlowConfig as availableLocationIds (no database change), only once an
// owner changes the picker. Nothing stored = every location, which is how every class behaved
// before, so a class nobody edits keeps working exactly as it did.
// Used by the booking page's "choose a class" step: a class is only offered at its locations.
// Scheduled classes themselves are never hidden by it.

export const AVAILABLE_LOCATIONS_KEY = "availableLocationIds"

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

function cleanIds(value: unknown) {
  if (!Array.isArray(value)) return []
  const ids = value.filter((entry): entry is string => typeof entry === "string").map((entry) => entry.trim()).filter(Boolean)
  return Array.from(new Set(ids))
}

/** The locations a class type is limited to, or null when it's offered everywhere (the default). */
export function classTypeAvailableLocationIds(bookingFlowConfig: unknown): string[] | null {
  const ids = cleanIds(asRecord(bookingFlowConfig)?.[AVAILABLE_LOCATIONS_KEY])
  return ids.length > 0 ? ids : null
}

/**
 * Whether the class is offered at this location. Stored locations that are no longer active don't
 * count; if none of them are active the class is offered everywhere again, so it never disappears.
 */
export function classTypeOfferedAtLocation(
  bookingFlowConfig: unknown,
  locationId: string | null | undefined,
  activeLocationIds?: readonly string[]
) {
  const ids = classTypeAvailableLocationIds(bookingFlowConfig)
  if (!ids || !locationId) return true
  const live = activeLocationIds ? ids.filter((id) => activeLocationIds.includes(id)) : ids
  return live.length === 0 || live.includes(locationId)
}

/**
 * The owner's choice from a save request: undefined when the picker wasn't changed (keep what is
 * stored), null for every location, else the chosen ids that are this studio's locations.
 */
export function requestedAvailableLocationIds(value: unknown, studioLocationIds: readonly string[]): string[] | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  const ids = cleanIds(value).filter((id) => studioLocationIds.includes(id))
  if (ids.length === 0) return null
  const everyLocation = studioLocationIds.every((id) => ids.includes(id))
  return everyLocation ? null : ids
}

/** The class type's settings to store: the booking options plus the location choice, if any. */
export function withClassTypeAvailableLocations<T extends Record<string, unknown>>(
  bookingFlowConfig: T | null,
  availableLocationIds: string[] | null
): (T & { availableLocationIds?: string[] }) | null {
  const base = bookingFlowConfig ? ({ ...bookingFlowConfig } as T & { availableLocationIds?: string[] }) : null
  if (base) delete base[AVAILABLE_LOCATIONS_KEY]
  if (!availableLocationIds || availableLocationIds.length === 0) return base
  return { ...(base || ({} as T)), availableLocationIds }
}
