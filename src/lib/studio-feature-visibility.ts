export type StudioFeatureVisibilityConfig = {
  classFlowsEnabled: boolean
  reportsEnabled: boolean
  inboxEnabled: boolean
  marketingEnabled: boolean
  communityEnabled: boolean
  storeEnabled: boolean
  leaderboardsEnabled: boolean
  vaultEnabled: boolean
  socialEnabled: boolean
  formsEnabled: boolean
  taskTrackerEnabled: boolean
}

export const DEFAULT_STUDIO_FEATURE_VISIBILITY: StudioFeatureVisibilityConfig = {
  classFlowsEnabled: true,
  reportsEnabled: true,
  inboxEnabled: true,
  marketingEnabled: true,
  communityEnabled: true,
  storeEnabled: true,
  leaderboardsEnabled: true,
  vaultEnabled: true,
  socialEnabled: true,
  formsEnabled: true,
  taskTrackerEnabled: true,
}

export const STUDIO_FEATURE_VISIBILITY_FIELDS = [
  "classFlowsEnabled",
  "reportsEnabled",
  "inboxEnabled",
  "marketingEnabled",
  "communityEnabled",
  "storeEnabled",
  "leaderboardsEnabled",
  "vaultEnabled",
  "socialEnabled",
  "formsEnabled",
  "taskTrackerEnabled",
] as const

export type StudioFeatureVisibilityField =
  (typeof STUDIO_FEATURE_VISIBILITY_FIELDS)[number]

export type GlobalFeatureVisibilityConfig = StudioFeatureVisibilityConfig

// Only CURRENT (HQ) may change these. Studio owners cannot switch them on or off themselves.
export const HQ_ONLY_STUDIO_FEATURE_VISIBILITY_FIELDS = ["taskTrackerEnabled"] as const satisfies readonly StudioFeatureVisibilityField[]

export function preserveHqOnlyFeatureVisibility(
  next: StudioFeatureVisibilityConfig,
  currentStoredValue: unknown
): StudioFeatureVisibilityConfig {
  const stored = resolveStudioFeatureVisibilityConfig(currentStoredValue)
  const result = { ...next }
  for (const key of HQ_ONLY_STUDIO_FEATURE_VISIBILITY_FIELDS) {
    result[key] = stored[key]
  }
  return result
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function resolveStudioFeatureVisibilityConfig(
  value: unknown
): StudioFeatureVisibilityConfig {
  if (!isRecord(value)) {
    return { ...DEFAULT_STUDIO_FEATURE_VISIBILITY }
  }

  return STUDIO_FEATURE_VISIBILITY_FIELDS.reduce<StudioFeatureVisibilityConfig>((acc, key) => {
    acc[key] = typeof value[key] === "boolean" ? value[key] : DEFAULT_STUDIO_FEATURE_VISIBILITY[key]
    return acc
  }, { ...DEFAULT_STUDIO_FEATURE_VISIBILITY })
}

export function sanitizeStudioFeatureVisibilityInput(
  value: unknown
): StudioFeatureVisibilityConfig | undefined {
  if (!isRecord(value)) {
    return undefined
  }

  return resolveStudioFeatureVisibilityConfig(value)
}

export function resolveGlobalFeatureVisibilityConfig(value: unknown): GlobalFeatureVisibilityConfig {
  return resolveStudioFeatureVisibilityConfig(value)
}

export function sanitizeGlobalFeatureVisibilityInput(
  value: unknown
): GlobalFeatureVisibilityConfig | undefined {
  return sanitizeStudioFeatureVisibilityInput(value)
}

export function applyGlobalFeatureVisibility(
  studioValue: unknown,
  globalValue: unknown,
  options?: {
    demoValue?: unknown
    isDemoStudio?: boolean
  }
): StudioFeatureVisibilityConfig {
  const studioConfig = resolveStudioFeatureVisibilityConfig(studioValue)
  const globalConfig = resolveGlobalFeatureVisibilityConfig(globalValue)
  const demoConfig = options?.isDemoStudio
    ? resolveStudioFeatureVisibilityConfig(options.demoValue)
    : DEFAULT_STUDIO_FEATURE_VISIBILITY

  return STUDIO_FEATURE_VISIBILITY_FIELDS.reduce<StudioFeatureVisibilityConfig>((acc, key) => {
    acc[key] = studioConfig[key] && globalConfig[key] && demoConfig[key]
    return acc
  }, { ...DEFAULT_STUDIO_FEATURE_VISIBILITY })
}
