import { STUDIO_FEATURES, getStudioFeatureDefinition } from "./registry"
import type { StudioFeatureDefinition, StudioFeatureValue, StudioFeatureValues } from "./types"

export class StudioFeatureInputError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

/** The value if it is valid for this switch, otherwise undefined. */
export function coerceStudioFeatureValue(feature: StudioFeatureDefinition, raw: unknown): StudioFeatureValue | undefined {
  if (feature.type === "boolean") return typeof raw === "boolean" ? raw : undefined
  if (feature.type === "choice") return typeof raw === "string" && feature.options.some((option) => option.value === raw) ? raw : undefined
  if (feature.type === "number") return typeof raw === "number" && Number.isInteger(raw) && raw >= feature.min && raw <= feature.max ? raw : undefined
  if (typeof raw !== "string") return undefined
  const text = raw.trim()
  return text.length <= feature.maxLength ? text : undefined
}

export function defaultStudioFeatureValues(features: readonly StudioFeatureDefinition[] = STUDIO_FEATURES): StudioFeatureValues {
  return Object.fromEntries(features.map((feature) => [feature.key, feature.default]))
}

// Stored values win only when they are still valid for the switch; anything else falls back to the default,
// so an old or hand-edited row can never switch on behaviour the registry does not allow.
export function resolveStudioFeatureValues(
  stored: readonly { key: string; value: unknown }[],
  features: readonly StudioFeatureDefinition[] = STUDIO_FEATURES
): StudioFeatureValues {
  const values = defaultStudioFeatureValues(features)
  const byKey = new Map(features.map((feature) => [feature.key, feature]))
  for (const row of stored) {
    const feature = byKey.get(row.key)
    if (!feature) continue
    const value = coerceStudioFeatureValue(feature, row.value)
    if (value !== undefined) values[feature.key] = value
  }
  return values
}

function describeExpected(feature: StudioFeatureDefinition) {
  if (feature.type === "boolean") return "on or off"
  if (feature.type === "choice") return `one of: ${feature.options.map((option) => option.label).join(", ")}`
  if (feature.type === "number") return `a whole number from ${feature.min} to ${feature.max}`
  return `text of up to ${feature.maxLength} characters`
}

/** Checks a { key: value } change set from CURRENT admin before anything is saved. */
export function parseStudioFeatureChanges(
  input: unknown,
  lookup: (key: string) => StudioFeatureDefinition | undefined = getStudioFeatureDefinition
): { key: string; value: StudioFeatureValue }[] {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new StudioFeatureInputError("Send the settings to change.")
  const entries = Object.entries(input as Record<string, unknown>)
  if (entries.length === 0) throw new StudioFeatureInputError("Nothing to save.")
  return entries.map(([key, raw]) => {
    const feature = lookup(key)
    if (!feature) throw new StudioFeatureInputError(`Unknown setting: ${key}.`)
    if (feature.planned) throw new StudioFeatureInputError(`"${feature.label}" is still being built, so it cannot be changed yet.`)
    const value = coerceStudioFeatureValue(feature, raw)
    if (value === undefined) throw new StudioFeatureInputError(`"${feature.label}" must be ${describeExpected(feature)}.`)
    return { key, value }
  })
}
