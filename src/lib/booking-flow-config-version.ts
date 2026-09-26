import { createHash } from "node:crypto"

// A short fingerprint of a studio's saved booking flow settings. The Booking flow page and the
// Welcome offer section send back the fingerprint they loaded; if the saved settings changed since
// (someone saved from the other page), the save is refused instead of overwriting their change.

export const BOOKING_FLOW_CHANGED_MESSAGE =
  "These settings were changed somewhere else. Reload to see the latest."

function stableJson(value: unknown): string {
  if (value === undefined) return "null"
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null"
  if (Array.isArray(value)) return `[${value.map((entry) => (entry === undefined ? "null" : stableJson(entry))).join(",")}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(",")}}`
}

/** The same settings always give the same fingerprint, whatever order the database returns keys in. */
export function bookingFlowConfigVersion(value: unknown) {
  return createHash("sha256").update(stableJson(value ?? null)).digest("hex").slice(0, 16)
}

/** True when the page sent a fingerprint and the saved settings no longer match it. */
export function bookingFlowConfigChangedSince(expectedVersion: unknown, savedValue: unknown) {
  if (typeof expectedVersion !== "string" || !expectedVersion) return false
  return expectedVersion !== bookingFlowConfigVersion(savedValue)
}
