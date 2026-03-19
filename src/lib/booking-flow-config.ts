export const BOOKING_FLOW_MODES = ["single", "recurring", "pack"] as const

export type BookingFlowMode = (typeof BOOKING_FLOW_MODES)[number]

export type StudioNormalBookingFlow = {
  enabledModes: BookingFlowMode[]
  defaultMode: BookingFlowMode
  subscriptionDiscountPercent: number
  subscriptionLabel: string
  subscriptionDescription: string
  packSizes: number[]
  packDiscountPercentBySize: Record<string, number>
  autoRenewPackEnabled: boolean
}

export type VaultBookingFlowConfig = {
  enabled: boolean
  headline: string
  subheadline: string
  showSubscriptionPlans: boolean
  showBundles: boolean
  showCourses: boolean
}

export type StudioBookingFlowConfig = {
  normal: StudioNormalBookingFlow
  vault: VaultBookingFlowConfig
}

export type ClassBookingFlowOverride = {
  enabledModes?: BookingFlowMode[] | null
  defaultMode?: BookingFlowMode | null
  subscriptionDiscountPercent?: number | null
  subscriptionLabel?: string | null
  subscriptionDescription?: string | null
  packSizes?: number[] | null
  packDiscountPercentBySize?: Record<string, number> | null
  autoRenewPackEnabled?: boolean | null
}

export const DEFAULT_STUDIO_BOOKING_FLOW_CONFIG: StudioBookingFlowConfig = {
  normal: {
    enabledModes: ["single", "recurring", "pack"],
    defaultMode: "single",
    subscriptionDiscountPercent: 15,
    subscriptionLabel: "Weekly Subscription",
    subscriptionDescription: "Reserve this class each week at a preferred rate.",
    packSizes: [5, 10, 20],
    packDiscountPercentBySize: {
      "5": 10,
      "10": 20,
      "20": 25,
    },
    autoRenewPackEnabled: true,
  },
  vault: {
    enabled: true,
    headline: "Train Beyond The Studio",
    subheadline: "Offer subscriptions, bundles, and signature learning content in a dedicated vault embed.",
    showSubscriptionPlans: true,
    showBundles: true,
    showCourses: true,
  },
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseJsonish<T>(value: unknown): T | null {
  if (isRecord(value) || Array.isArray(value)) {
    return value as T
  }
  if (typeof value !== "string" || !value.trim()) return null
  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}

function clampPercent(value: unknown, fallback: number) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(0, Math.min(100, Math.round(parsed * 10) / 10))
}

function normalizeMode(value: unknown): BookingFlowMode | null {
  return BOOKING_FLOW_MODES.includes(value as BookingFlowMode) ? (value as BookingFlowMode) : null
}

function normalizeModeList(value: unknown, fallback: BookingFlowMode[]) {
  if (!Array.isArray(value)) return fallback
  const next = value
    .map((entry) => normalizeMode(entry))
    .filter((entry): entry is BookingFlowMode => entry !== null)
  return next.length > 0 ? Array.from(new Set(next)) : fallback
}

function normalizePackSizes(value: unknown, fallback: number[]) {
  if (!Array.isArray(value)) return fallback
  const next = value
    .map((entry) => Number(entry))
    .filter((entry) => Number.isFinite(entry) && entry >= 1 && entry <= 100)
    .map((entry) => Math.round(entry))
  return next.length > 0 ? Array.from(new Set(next)).sort((a, b) => a - b) : fallback
}

function normalizeDiscountMap(value: unknown, packSizes: number[], fallback: Record<string, number>) {
  if (!isRecord(value)) {
    return Object.fromEntries(
      packSizes.map((size) => [String(size), fallback[String(size)] ?? DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.packDiscountPercentBySize[String(size)] ?? 0])
    )
  }

  return Object.fromEntries(
    packSizes.map((size) => {
      const key = String(size)
      return [key, clampPercent(value[key], fallback[key] ?? 0)]
    })
  )
}

function normalizeOptionalText(value: unknown) {
  if (value === undefined || value === null) return null
  const text = String(value).trim()
  return text.length > 0 ? text : null
}

export function parseStudioBookingFlowConfig(value: unknown): StudioBookingFlowConfig {
  const parsed = parseJsonish<Record<string, unknown>>(value)
  const normalSource = isRecord(parsed?.normal) ? parsed.normal : {}
  const vaultSource = isRecord(parsed?.vault) ? parsed.vault : {}

  const enabledModes = normalizeModeList(
    normalSource.enabledModes,
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.enabledModes
  )
  const defaultMode =
    normalizeMode(normalSource.defaultMode) && enabledModes.includes(normalSource.defaultMode as BookingFlowMode)
      ? (normalSource.defaultMode as BookingFlowMode)
      : enabledModes[0] || DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.defaultMode
  const packSizes = normalizePackSizes(
    normalSource.packSizes,
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.packSizes
  )

  return {
    normal: {
      enabledModes,
      defaultMode,
      subscriptionDiscountPercent: clampPercent(
        normalSource.subscriptionDiscountPercent,
        DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.subscriptionDiscountPercent
      ),
      subscriptionLabel:
        normalizeOptionalText(normalSource.subscriptionLabel) ||
        DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.subscriptionLabel,
      subscriptionDescription:
        normalizeOptionalText(normalSource.subscriptionDescription) ||
        DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.subscriptionDescription,
      packSizes,
      packDiscountPercentBySize: normalizeDiscountMap(
        normalSource.packDiscountPercentBySize,
        packSizes,
        DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.packDiscountPercentBySize
      ),
      autoRenewPackEnabled:
        typeof normalSource.autoRenewPackEnabled === "boolean"
          ? normalSource.autoRenewPackEnabled
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.autoRenewPackEnabled,
    },
    vault: {
      enabled:
        typeof vaultSource.enabled === "boolean"
          ? vaultSource.enabled
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.vault.enabled,
      headline:
        normalizeOptionalText(vaultSource.headline) || DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.vault.headline,
      subheadline:
        normalizeOptionalText(vaultSource.subheadline) ||
        DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.vault.subheadline,
      showSubscriptionPlans:
        typeof vaultSource.showSubscriptionPlans === "boolean"
          ? vaultSource.showSubscriptionPlans
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.vault.showSubscriptionPlans,
      showBundles:
        typeof vaultSource.showBundles === "boolean"
          ? vaultSource.showBundles
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.vault.showBundles,
      showCourses:
        typeof vaultSource.showCourses === "boolean"
          ? vaultSource.showCourses
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.vault.showCourses,
    },
  }
}

export function parseClassBookingFlowOverride(value: unknown): ClassBookingFlowOverride | null {
  const parsed = parseJsonish<Record<string, unknown>>(value)
  if (!parsed) return null

  const enabledModes = Array.isArray(parsed.enabledModes)
    ? normalizeModeList(parsed.enabledModes, [])
    : null
  const packSizes = Array.isArray(parsed.packSizes)
    ? normalizePackSizes(parsed.packSizes, [])
    : null

  return {
    enabledModes,
    defaultMode: normalizeMode(parsed.defaultMode),
    subscriptionDiscountPercent:
      parsed.subscriptionDiscountPercent === undefined || parsed.subscriptionDiscountPercent === null
        ? null
        : clampPercent(parsed.subscriptionDiscountPercent, DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.subscriptionDiscountPercent),
    subscriptionLabel: normalizeOptionalText(parsed.subscriptionLabel),
    subscriptionDescription: normalizeOptionalText(parsed.subscriptionDescription),
    packSizes,
    packDiscountPercentBySize:
      packSizes && isRecord(parsed.packDiscountPercentBySize)
        ? normalizeDiscountMap(parsed.packDiscountPercentBySize, packSizes, DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.packDiscountPercentBySize)
        : null,
    autoRenewPackEnabled:
      typeof parsed.autoRenewPackEnabled === "boolean" ? parsed.autoRenewPackEnabled : null,
  }
}

export function resolveClassBookingFlow(args: {
  studioConfig: unknown
  classOverride?: unknown
}): StudioNormalBookingFlow {
  const studioConfig = parseStudioBookingFlowConfig(args.studioConfig)
  const classOverride = parseClassBookingFlowOverride(args.classOverride)
  if (!classOverride) {
    return studioConfig.normal
  }

  const enabledModes =
    classOverride.enabledModes && classOverride.enabledModes.length > 0
      ? classOverride.enabledModes
      : studioConfig.normal.enabledModes
  const defaultMode =
    classOverride.defaultMode && enabledModes.includes(classOverride.defaultMode)
      ? classOverride.defaultMode
      : enabledModes.includes(studioConfig.normal.defaultMode)
        ? studioConfig.normal.defaultMode
        : enabledModes[0] || "single"
  const packSizes =
    classOverride.packSizes && classOverride.packSizes.length > 0
      ? classOverride.packSizes
      : studioConfig.normal.packSizes

  return {
    enabledModes,
    defaultMode,
    subscriptionDiscountPercent:
      classOverride.subscriptionDiscountPercent ?? studioConfig.normal.subscriptionDiscountPercent,
    subscriptionLabel: classOverride.subscriptionLabel || studioConfig.normal.subscriptionLabel,
    subscriptionDescription:
      classOverride.subscriptionDescription || studioConfig.normal.subscriptionDescription,
    packSizes,
    packDiscountPercentBySize:
      classOverride.packDiscountPercentBySize
        ? normalizeDiscountMap(
            classOverride.packDiscountPercentBySize,
            packSizes,
            studioConfig.normal.packDiscountPercentBySize
          )
        : normalizeDiscountMap(
            studioConfig.normal.packDiscountPercentBySize,
            packSizes,
            studioConfig.normal.packDiscountPercentBySize
          ),
    autoRenewPackEnabled:
      classOverride.autoRenewPackEnabled ?? studioConfig.normal.autoRenewPackEnabled,
  }
}

export function sanitizeStudioBookingFlowConfigInput(value: unknown) {
  return parseStudioBookingFlowConfig(value)
}

export function sanitizeClassBookingFlowOverrideInput(value: unknown) {
  const parsed = parseClassBookingFlowOverride(value)
  if (!parsed) return null

  const hasContent = Object.values(parsed).some((entry) => {
    if (Array.isArray(entry)) return entry.length > 0
    if (entry && typeof entry === "object") return Object.keys(entry).length > 0
    return entry !== null && entry !== undefined
  })

  return hasContent ? parsed : null
}

export function calculateBookingFlowPrice(args: {
  basePrice: number
  bookingType: BookingFlowMode
  flow: StudioNormalBookingFlow
  packSize?: number
}) {
  const basePrice = Number.isFinite(args.basePrice) ? args.basePrice : 0
  if (args.bookingType === "recurring") {
    return basePrice * (1 - args.flow.subscriptionDiscountPercent / 100)
  }

  if (args.bookingType === "pack") {
    const packSize = args.packSize && args.flow.packSizes.includes(args.packSize) ? args.packSize : args.flow.packSizes[0] || 1
    const discountPercent = args.flow.packDiscountPercentBySize[String(packSize)] ?? 0
    return basePrice * packSize * (1 - discountPercent / 100)
  }

  return basePrice
}

export function isBookingTypeAllowed(flow: StudioNormalBookingFlow, bookingType: string): bookingType is BookingFlowMode {
  return BOOKING_FLOW_MODES.includes(bookingType as BookingFlowMode) && flow.enabledModes.includes(bookingType as BookingFlowMode)
}
