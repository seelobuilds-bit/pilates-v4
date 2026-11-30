import { parseClassEventSettings, serializeClassEventSettings, type StoredClassEventSettings } from "./class-event-settings"
import { classAccessRulesFromConfig, parseClassAccessRules, serializeClassAccessRules, type StoredClassAccessRules } from "./class-access-rules"

export const BOOKING_FLOW_MODES = ["intro", "single", "recurring", "pack"] as const

export type BookingFlowMode = (typeof BOOKING_FLOW_MODES)[number]
export type BookingFlowBillingInterval = "week" | "month"
export type PublicAvailabilityDisplay = "exact" | "low_only" | "hidden"

export type BookingFlowSingleOffer = {
  id: string
  label: string
  description: string
  pricingMode: "classPrice" | "fixedPrice" | "discountPercent"
  fixedPrice: number | null
  discountPercent: number | null
}

export type BookingFlowSubscriptionOffer = {
  id: string
  label: string
  description: string
  billingInterval: BookingFlowBillingInterval
  intervalCount: number
  creditsPerInterval: number
  discountPercent: number
  fixedPrice?: number | null
}

export type BookingFlowPackOffer = {
  id: string
  label: string
  description: string
  packSize: number
  discountPercent: number
  autoRenewEnabled: boolean
  fixedPrice?: number | null
  expiresAfterDays?: number | null
  /** Shown instead of "Buy N credits" when the count isn't the point ("Unlimited classes for 14 days"). */
  termsLabel?: string | null
  /** An unlimited pass: its days start with the first booked class (it has no expiresAfterDays). */
  daysFromFirstClass?: number | null
}

export type BookingFlowIntroOffer = {
  id: string
  label: string
  description: string
  packSize: number
  discountPercent: number
  fixedPrice?: number | null
  expiresAfterDays?: number | null
}

export type BookingFlowLocationOverride = {
  locationId?: string | null
  locationName?: string | null
  enabledModes?: BookingFlowMode[] | null
  defaultMode?: BookingFlowMode | null
  defaultSelection?: BookingFlowDefaultSelection | null
  singleOffers?: BookingFlowSingleOffer[] | null
  subscriptionOffers?: BookingFlowSubscriptionOffer[] | null
  packOffers?: BookingFlowPackOffer[] | null
  introOffers?: BookingFlowIntroOffer[] | null
}

export type BookingFlowDefaultSelection = {
  mode: BookingFlowMode
  offerId: string | null
}

/**
 * Who may buy the intro offer (Marketing › Offers › Welcome offer). "not_bought_before" is the
 * default for every studio: anyone who has never bought it. "new_customers_only": only before
 * their first booking. Studio-wide; checked in src/lib/intro-offer-eligibility.ts.
 */
export type IntroOfferEligibility = "not_bought_before" | "new_customers_only"
export const DEFAULT_INTRO_OFFER_ELIGIBILITY: IntroOfferEligibility = "not_bought_before"

export function normalizeIntroOfferEligibility(value: unknown): IntroOfferEligibility {
  return value === "new_customers_only" ? "new_customers_only" : DEFAULT_INTRO_OFFER_ELIGIBILITY
}

/**
 * Which studio photos the members' booking pages show (only while the studio's own look,
 * `booking.studioBranding`, is on). All shown by default, as before this setting existed.
 */
export type BookingPhotoDisplay = {
  events: boolean
  locations: boolean
  classTypes: boolean
}

export const DEFAULT_BOOKING_PHOTO_DISPLAY: BookingPhotoDisplay = { events: true, locations: true, classTypes: true }

export function normalizeBookingPhotoDisplay(value: unknown): BookingPhotoDisplay {
  const source = isRecord(value) ? value : {}
  return {
    events: typeof source.events === "boolean" ? source.events : DEFAULT_BOOKING_PHOTO_DISPLAY.events,
    locations: typeof source.locations === "boolean" ? source.locations : DEFAULT_BOOKING_PHOTO_DISPLAY.locations,
    classTypes: typeof source.classTypes === "boolean" ? source.classTypes : DEFAULT_BOOKING_PHOTO_DISPLAY.classTypes,
  }
}

export type StudioNormalBookingFlow = {
  /** Studio-wide only (see IntroOfferEligibility); class and location flows don't carry it. */
  introOfferEligibility?: IntroOfferEligibility
  /** Studio-wide only: which photos the members' booking pages show. */
  photoDisplay?: BookingPhotoDisplay
  enabledModes: BookingFlowMode[]
  defaultMode: BookingFlowMode
  defaultSelection: BookingFlowDefaultSelection
  defaultPublicView: "guided" | "schedule"
  publicViewToggleEnabled: boolean
  buyCreditsOnlyEnabled: boolean
  bookingStartDate: string | null
  maxAdvanceBookingDays: number
  memberMaxAdvanceBookingDays: number
  // Booking against next period's membership credits, and how long held bookings
  // survive a failed renewal payment (0 = released as soon as the payment fails for good).
  nextPeriodMembershipCredits: { enabled: boolean; failedPaymentGraceDays: number }
  publicAvailabilityDisplay: PublicAvailabilityDisplay
  lowAvailabilityThreshold: number
  hideClassTypeNames: boolean
  hideTeacherNames: boolean
  hiddenClassTypeIds: string[]
  hiddenTeacherIds: string[]
  subscriptionDiscountPercent: number
  subscriptionLabel: string
  subscriptionDescription: string
  packSizes: number[]
  packDiscountPercentBySize: Record<string, number>
  autoRenewPackEnabled: boolean
  singleOffers: BookingFlowSingleOffer[]
  subscriptionOffers: BookingFlowSubscriptionOffer[]
  packOffers: BookingFlowPackOffer[]
  introOffers: BookingFlowIntroOffer[]
  locationOverrides?: BookingFlowLocationOverride[]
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
  defaultSelection?: BookingFlowDefaultSelection | null
  subscriptionDiscountPercent?: number | null
  subscriptionLabel?: string | null
  subscriptionDescription?: string | null
  packSizes?: number[] | null
  packDiscountPercentBySize?: Record<string, number> | null
  autoRenewPackEnabled?: boolean | null
  singleOffers?: BookingFlowSingleOffer[] | null
  subscriptionOffers?: BookingFlowSubscriptionOffer[] | null
  packOffers?: BookingFlowPackOffer[] | null
  introOffers?: BookingFlowIntroOffer[] | null
  locationOverrides?: BookingFlowLocationOverride[] | null
  /** Event ticks (see class-event-settings.ts). Not a pricing override. */
  event?: StoredClassEventSettings | null
  /** "Who can book and how" switches (see class-access-rules.ts). Not a pricing override. */
  access?: StoredClassAccessRules | null
}

export const DEFAULT_STUDIO_BOOKING_FLOW_CONFIG: StudioBookingFlowConfig = {
  normal: {
    introOfferEligibility: "not_bought_before",
    photoDisplay: { ...DEFAULT_BOOKING_PHOTO_DISPLAY },
    enabledModes: ["single", "recurring", "pack"],
    defaultMode: "single",
    defaultSelection: {
      mode: "single",
      offerId: "single-drop-in",
    },
    defaultPublicView: "guided",
    publicViewToggleEnabled: true,
    buyCreditsOnlyEnabled: true,
    bookingStartDate: null,
    maxAdvanceBookingDays: 14,
    memberMaxAdvanceBookingDays: 14,
    nextPeriodMembershipCredits: { enabled: true, failedPaymentGraceDays: 0 },
    publicAvailabilityDisplay: "exact",
    lowAvailabilityThreshold: 2,
    hideClassTypeNames: false,
    hideTeacherNames: false,
    hiddenClassTypeIds: [],
    hiddenTeacherIds: [],
    subscriptionDiscountPercent: 15,
    subscriptionLabel: "Weekly Membership",
    subscriptionDescription: "Reserve this class each week at a preferred rate.",
    packSizes: [5, 10, 20],
    packDiscountPercentBySize: {
      "5": 10,
      "10": 20,
      "20": 25,
    },
    autoRenewPackEnabled: true,
    singleOffers: [
      {
        id: "single-drop-in",
        label: "Single Session",
        description: "Book this class as a one-off drop-in.",
        pricingMode: "classPrice",
        fixedPrice: null,
        discountPercent: null,
      },
    ],
    subscriptionOffers: [
      {
        id: "subscription-weekly",
        label: "Weekly Membership",
        description: "Reserve this class each week at a preferred rate.",
        billingInterval: "week",
        intervalCount: 1,
        creditsPerInterval: 1,
        discountPercent: 15,
        fixedPrice: null,
      },
    ],
    packOffers: [
      {
        id: "pack-5",
        label: "5 Class Pack",
        description: "A lighter bundle for occasional clients.",
        packSize: 5,
        discountPercent: 10,
        autoRenewEnabled: true,
        fixedPrice: null,
        expiresAfterDays: null,
      },
      {
        id: "pack-10",
        label: "10 Class Pack",
        description: "A balanced credit bundle for regulars.",
        packSize: 10,
        discountPercent: 20,
        autoRenewEnabled: true,
        fixedPrice: null,
        expiresAfterDays: null,
      },
      {
        id: "pack-20",
        label: "20 Class Pack",
        description: "Best for committed clients who want the biggest saving.",
        packSize: 20,
        discountPercent: 25,
        autoRenewEnabled: true,
        fixedPrice: null,
        expiresAfterDays: null,
      },
    ],
    introOffers: [
      {
        id: "intro-4",
        label: "Intro Offer",
        description: "First-time clients can try the studio with a starter credit bundle.",
        packSize: 4,
        discountPercent: 0,
        fixedPrice: null,
        expiresAfterDays: null,
      },
    ],
    locationOverrides: [],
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

function clampMoney(value: unknown, fallback: number | null) {
  if (value === null || value === undefined || value === "") return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return Math.round(parsed * 100) / 100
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

function normalizeDateOnly(value: unknown) {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null

  const parsed = new Date(`${trimmed}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toISOString().slice(0, 10) === trimmed ? trimmed : null
}

function normalizeStringList(value: unknown) {
  if (!Array.isArray(value)) return []
  return Array.from(
    new Set(
      value
        .map((entry) => normalizeOptionalText(entry))
        .filter((entry): entry is string => Boolean(entry))
    )
  )
}

function normalizeBillingInterval(value: unknown, fallback: BookingFlowBillingInterval): BookingFlowBillingInterval {
  return value === "month" ? "month" : value === "week" ? "week" : fallback
}

function normalizeIntervalCount(value: unknown, fallback: number) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(1, Math.min(12, Math.round(parsed)))
}

function normalizeOptionalPositiveInt(value: unknown, fallback: number | null = null) {
  if (value === null || value === undefined || value === "") return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.round(parsed)
}

function normalizePositiveIntInRange(value: unknown, fallback: number, min: number, max: number) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(min, Math.min(max, Math.round(parsed)))
}

function normalizeId(value: unknown, fallback: string) {
  const text = normalizeOptionalText(value)
  if (!text) return fallback
  return text
}

function deriveSingleOffersFromLegacy(): BookingFlowSingleOffer[] {
  return [
    {
      id: "single-drop-in",
      label: "Single Session",
      description: "Book this class as a one-off drop-in.",
      pricingMode: "classPrice",
      fixedPrice: null,
      discountPercent: null,
    },
  ]
}

function deriveSubscriptionOffersFromLegacy(source: Record<string, unknown>): BookingFlowSubscriptionOffer[] {
  const label =
    normalizeOptionalText(source.subscriptionLabel) ||
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.subscriptionLabel
  return [
    {
      id: "subscription-weekly",
      label,
      description:
        normalizeOptionalText(source.subscriptionDescription) ||
        DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.subscriptionDescription,
      billingInterval: "week",
      intervalCount: 1,
      creditsPerInterval: inferCreditCountFromText("subscription-weekly", label, 1),
      discountPercent: clampPercent(
        source.subscriptionDiscountPercent,
        DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.subscriptionDiscountPercent
      ),
    },
  ]
}

function derivePackOffersFromLegacy(source: Record<string, unknown>): BookingFlowPackOffer[] {
  const packSizes = normalizePackSizes(
    source.packSizes,
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.packSizes
  )
  const discounts = normalizeDiscountMap(
    source.packDiscountPercentBySize,
    packSizes,
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.packDiscountPercentBySize
  )
  const autoRenewEnabled =
    typeof source.autoRenewPackEnabled === "boolean"
      ? source.autoRenewPackEnabled
      : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.autoRenewPackEnabled

  return packSizes.map((size) => ({
    id: `pack-${size}`,
    label: `${size} Class Pack`,
    description: `Pre-purchase ${size} classes with a ${discounts[String(size)] ?? 0}% saving.`,
    packSize: size,
    discountPercent: discounts[String(size)] ?? 0,
    autoRenewEnabled,
    expiresAfterDays: normalizeOptionalPositiveInt(source.packExpiresAfterDays, null),
  }))
}

function inferCreditCountFromText(id: unknown, label: unknown, fallback: number) {
  const idText = normalizeOptionalText(id)
  const labelText = normalizeOptionalText(label)
  const hintedValue =
    idText?.match(/(?:membership|subscription|pack|credit|class)-(\d+)/i)?.[1] ||
    labelText?.match(/^(\d+)\s+(?:class|credit)/i)?.[1] ||
    labelText?.match(/(\d+)\s+(?:class|classes|credits?)/i)?.[1]
  if (!hintedValue) return fallback
  const parsed = Number(hintedValue)
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 1000) return fallback
  return Math.round(parsed)
}

function normalizeSingleOffers(value: unknown) {
  if (!Array.isArray(value)) return deriveSingleOffersFromLegacy()

  const next = value
    .map((entry, index) => {
      const source = isRecord(entry) ? entry : {}
      return {
        id: normalizeId(source.id, `single-${index + 1}`),
        label: normalizeOptionalText(source.label) || `Single Offer ${index + 1}`,
        description: normalizeOptionalText(source.description) || "",
        pricingMode:
          source.pricingMode === "fixedPrice" || source.pricingMode === "discountPercent"
            ? source.pricingMode
            : "classPrice",
        fixedPrice: clampMoney(source.fixedPrice, null),
        discountPercent:
          source.pricingMode === "discountPercent"
            ? clampPercent(source.discountPercent, 0)
            : clampPercent(source.discountPercent, 0),
      } satisfies BookingFlowSingleOffer
    })
    .filter((offer) => offer.label.trim().length > 0)

  return next.length > 0 ? next : deriveSingleOffersFromLegacy()
}

function normalizeSubscriptionOffers(value: unknown, fallbackSource: Record<string, unknown>) {
  if (!Array.isArray(value)) return deriveSubscriptionOffersFromLegacy(fallbackSource)

  const next = value
    .map((entry, index) => {
      const source = isRecord(entry) ? entry : {}
      return {
        id: normalizeId(source.id, `subscription-${index + 1}`),
        label: normalizeOptionalText(source.label) || `Subscription ${index + 1}`,
        description: normalizeOptionalText(source.description) || "",
        billingInterval: normalizeBillingInterval(source.billingInterval, "week"),
        intervalCount: normalizeIntervalCount(source.intervalCount, 1),
        creditsPerInterval: normalizeOptionalPositiveInt(
          source.creditsPerInterval,
          inferCreditCountFromText(source.id, source.label, 1)
        ) || 1,
        discountPercent: clampPercent(source.discountPercent, 0),
        fixedPrice: clampMoney(source.fixedPrice, null),
      } satisfies BookingFlowSubscriptionOffer
    })
    .filter((offer) => offer.label.trim().length > 0)

  return next.length > 0 ? next : deriveSubscriptionOffersFromLegacy(fallbackSource)
}

function inferPackSizeFromMetadata(source: Record<string, unknown>, fallback: number) {
  const idText = normalizeOptionalText(source.id)
  const labelText = normalizeOptionalText(source.label)
  const idMatch = idText?.match(/^pack-(\d+)$/i)
  const labelMatch = labelText?.match(/^(\d+)\s+class\s+pack\b/i)
  const hintedValue = idMatch?.[1] ?? labelMatch?.[1]
  if (!hintedValue) return fallback
  const parsed = Number(hintedValue)
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) return fallback
  return Math.round(parsed)
}

/** A pack's size: 1 to 100 classes, the same limit as a pack named "N Class Pack" and as an offer link. */
function normalizePackSize(value: unknown, fallback: number) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(1, Math.min(100, Math.round(parsed)))
}

function normalizePackOffers(value: unknown, fallbackSource: Record<string, unknown>) {
  if (!Array.isArray(value)) return derivePackOffersFromLegacy(fallbackSource)

  const next = value
    .map((entry, index) => {
      const source = isRecord(entry) ? entry : {}
      // The booking page reads an offer link's pack through here too. Its size used to be capped at
      // 12 and its wording dropped, so "unlimited for 14 days" showed as "Buy 12 credits" (Nov 2026).
      const packSize = inferPackSizeFromMetadata(
        source,
        normalizePackSize(source.packSize, index + 1)
      )
      const termsLabel = normalizeOptionalText(source.termsLabel)
      const daysFromFirstClass = normalizeOptionalPositiveInt(source.daysFromFirstClass, null)
      return {
        id: normalizeId(source.id, `pack-${packSize}`),
        label: normalizeOptionalText(source.label) || `${packSize} Class Pack`,
        description: normalizeOptionalText(source.description) || "",
        packSize,
        discountPercent: clampPercent(source.discountPercent, 0),
        autoRenewEnabled:
          typeof source.autoRenewEnabled === "boolean"
            ? source.autoRenewEnabled
            : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.autoRenewPackEnabled,
        fixedPrice: clampMoney(source.fixedPrice, null),
        expiresAfterDays: normalizeOptionalPositiveInt(source.expiresAfterDays, null),
        ...(termsLabel ? { termsLabel } : {}),
        ...(daysFromFirstClass ? { daysFromFirstClass } : {}),
      } satisfies BookingFlowPackOffer
    })
    .filter((offer) => offer.packSize >= 1)

  return next.length > 0
    ? next.sort((left, right) => left.packSize - right.packSize)
    : derivePackOffersFromLegacy(fallbackSource)
}

function normalizeIntroOffers(value: unknown) {
  if (!Array.isArray(value)) return DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.introOffers

  const next = value
    .map((entry, index) => {
      const source = isRecord(entry) ? entry : {}
      const packSize = inferPackSizeFromMetadata(
        source,
        normalizeIntervalCount(source.packSize, index + 1)
      )
      return {
        id: normalizeId(source.id, `intro-${packSize}`),
        label: normalizeOptionalText(source.label) || `Intro Offer ${index + 1}`,
        description: normalizeOptionalText(source.description) || "",
        packSize,
        discountPercent: clampPercent(source.discountPercent, 0),
        fixedPrice: clampMoney(source.fixedPrice, null),
        expiresAfterDays: normalizeOptionalPositiveInt(source.expiresAfterDays, null),
      } satisfies BookingFlowIntroOffer
    })
    .filter((offer) => offer.packSize >= 1)

  return next.length > 0
    ? next.sort((left, right) => left.packSize - right.packSize)
    : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.introOffers
}

function normalizeLocationOverrides(value: unknown): BookingFlowLocationOverride[] {
  if (!Array.isArray(value)) return []

  return value
    .map((entry) => {
      const source = isRecord(entry) ? entry : {}
      const singleOffers = Array.isArray(source.singleOffers)
        ? normalizeSingleOffers(source.singleOffers)
        : null
      const subscriptionOffers = Array.isArray(source.subscriptionOffers)
        ? normalizeSubscriptionOffers(source.subscriptionOffers, source)
        : null
      const packOffers = Array.isArray(source.packOffers)
        ? normalizePackOffers(source.packOffers, source)
        : null
      const introOffers = Array.isArray(source.introOffers)
        ? normalizeIntroOffers(source.introOffers)
        : null
      const enabledModes = Array.isArray(source.enabledModes)
        ? normalizeModeList(source.enabledModes, [])
        : null
      const defaultMode = normalizeMode(source.defaultMode)

      return {
        locationId: normalizeOptionalText(source.locationId),
        locationName: normalizeOptionalText(source.locationName),
        enabledModes,
        defaultMode,
        defaultSelection: isRecord(source.defaultSelection)
          ? {
              mode: normalizeMode(source.defaultSelection.mode) || "single",
              offerId: normalizeOptionalText(source.defaultSelection.offerId),
            }
          : null,
        singleOffers,
        subscriptionOffers,
        packOffers,
        introOffers,
      } satisfies BookingFlowLocationOverride
    })
    .filter((override) => override.locationId || override.locationName)
}

function mergeFixedPriceOverrides<T extends { id: string; fixedPrice?: number | null }>(
  baseOffers: T[],
  overrideOffers?: T[] | null
) {
  if (!overrideOffers || overrideOffers.length === 0) return baseOffers

  const overrideById = new Map(overrideOffers.map((offer) => [offer.id, offer]))
  const merged = baseOffers.map((baseOffer) => {
    const override = overrideById.get(baseOffer.id)
    if (!override) return baseOffer
    // A location only sets its own price. Its saved copy of the offer is a snapshot taken when that
    // price was first set, so everything else (expiry, size, wording) comes from the studio's offer:
    // Reformed's Intro Offer lost its 35-day expiry this way (Jul-Nov 2026).
    return {
      ...baseOffer,
      fixedPrice:
        override.fixedPrice === null || override.fixedPrice === undefined
          ? baseOffer.fixedPrice ?? null
          : override.fixedPrice,
    }
  })

  const baseIds = new Set(baseOffers.map((offer) => offer.id))
  for (const override of overrideOffers) {
    if (!baseIds.has(override.id)) merged.push(override)
  }

  return merged
}

function inferEnabledModes(args: {
  explicit: unknown
  singleOffers: BookingFlowSingleOffer[]
  subscriptionOffers: BookingFlowSubscriptionOffer[]
  packOffers: BookingFlowPackOffer[]
  introOffers: BookingFlowIntroOffer[]
}) {
  if (Array.isArray(args.explicit)) {
    const normalized = normalizeModeList(args.explicit, [])
    if (normalized.length > 0) return normalized
  }

  const modes: BookingFlowMode[] = []
  if (args.singleOffers.length > 0) modes.push("single")
  if (args.subscriptionOffers.length > 0) modes.push("recurring")
  if (args.packOffers.length > 0) modes.push("pack")
  if (args.introOffers.length > 0) modes.push("intro")
  return modes.length > 0 ? modes : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.enabledModes
}

function getOffersForModeInternal(flow: {
  singleOffers: BookingFlowSingleOffer[]
  subscriptionOffers: BookingFlowSubscriptionOffer[]
  packOffers: BookingFlowPackOffer[]
  introOffers: BookingFlowIntroOffer[]
}, mode: BookingFlowMode) {
  if (mode === "intro") return flow.introOffers
  if (mode === "single") return flow.singleOffers
  if (mode === "recurring") return flow.subscriptionOffers
  return flow.packOffers
}

function normalizeDefaultSelection(args: {
  source: unknown
  enabledModes: BookingFlowMode[]
  defaultModeFallback: BookingFlowMode
  singleOffers: BookingFlowSingleOffer[]
  subscriptionOffers: BookingFlowSubscriptionOffer[]
  packOffers: BookingFlowPackOffer[]
  introOffers: BookingFlowIntroOffer[]
}) {
  const source = isRecord(args.source) ? args.source : {}
  const requestedMode = normalizeMode(source.mode)
  const selectedMode = requestedMode && args.enabledModes.includes(requestedMode)
    ? requestedMode
    : args.enabledModes.includes(args.defaultModeFallback)
      ? args.defaultModeFallback
      : args.enabledModes[0] || "single"

  const offers = getOffersForModeInternal(
    {
      singleOffers: args.singleOffers,
      subscriptionOffers: args.subscriptionOffers,
      packOffers: args.packOffers,
      introOffers: args.introOffers,
    },
    selectedMode
  )
  const requestedOfferId = normalizeOptionalText(source.offerId)
  const selectedOfferId = offers.find((offer) => offer.id === requestedOfferId)?.id || offers[0]?.id || null

  return {
    mode: selectedMode,
    offerId: selectedOfferId,
  } satisfies BookingFlowDefaultSelection
}

function deriveLegacyValues(args: {
  enabledModes: BookingFlowMode[]
  defaultSelection: BookingFlowDefaultSelection
  singleOffers: BookingFlowSingleOffer[]
  subscriptionOffers: BookingFlowSubscriptionOffer[]
  packOffers: BookingFlowPackOffer[]
  introOffers: BookingFlowIntroOffer[]
}) {
  const primarySubscription =
    args.subscriptionOffers.find((offer) => offer.id === args.defaultSelection.offerId) ||
    args.subscriptionOffers[0] ||
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.subscriptionOffers[0]
  const packOffers = args.packOffers.length > 0 ? args.packOffers : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.packOffers
  const packSizes = Array.from(new Set(packOffers.map((offer) => offer.packSize))).sort((a, b) => a - b)
  const packDiscountPercentBySize = Object.fromEntries(
    packOffers.map((offer) => [String(offer.packSize), clampPercent(offer.discountPercent, 0)])
  )
  const defaultMode = args.defaultSelection.mode

  return {
    defaultMode,
    subscriptionDiscountPercent: primarySubscription.discountPercent,
    subscriptionLabel: primarySubscription.label,
    subscriptionDescription: primarySubscription.description,
    packSizes,
    packDiscountPercentBySize,
    autoRenewPackEnabled: packOffers.some((offer) => offer.autoRenewEnabled),
  }
}

export function parseStudioBookingFlowConfig(value: unknown): StudioBookingFlowConfig {
  const parsed = parseJsonish<Record<string, unknown>>(value)
  const normalSource = isRecord(parsed?.normal) ? parsed.normal : {}
  const vaultSource = isRecord(parsed?.vault) ? parsed.vault : {}

  const singleOffers = normalizeSingleOffers(normalSource.singleOffers)
  const subscriptionOffers = normalizeSubscriptionOffers(normalSource.subscriptionOffers, normalSource)
  const packOffers = normalizePackOffers(normalSource.packOffers, normalSource)
  const introOffers = normalizeIntroOffers(normalSource.introOffers)
  const locationOverrides = normalizeLocationOverrides(normalSource.locationOverrides)
  const enabledModes = inferEnabledModes({
    explicit: normalSource.enabledModes ?? DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.enabledModes,
    singleOffers,
    subscriptionOffers,
    packOffers,
    introOffers,
  })
  const defaultMode =
    normalizeMode(normalSource.defaultMode) && enabledModes.includes(normalSource.defaultMode as BookingFlowMode)
      ? (normalSource.defaultMode as BookingFlowMode)
      : enabledModes[0] || DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.defaultMode
  const defaultSelection = normalizeDefaultSelection({
    source: normalSource.defaultSelection,
    enabledModes,
    defaultModeFallback: defaultMode,
    singleOffers,
    subscriptionOffers,
    packOffers,
    introOffers,
  })
  const legacy = deriveLegacyValues({
    enabledModes,
    defaultSelection,
    singleOffers,
    subscriptionOffers,
    packOffers,
    introOffers,
  })
  const maxAdvanceBookingDays = normalizePositiveIntInRange(
    normalSource.maxAdvanceBookingDays,
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.maxAdvanceBookingDays,
    1,
    365
  )
  const memberMaxAdvanceBookingDays = normalizePositiveIntInRange(
    normalSource.memberMaxAdvanceBookingDays,
    maxAdvanceBookingDays,
    1,
    365
  )
  const nextPeriodSource = isRecord(normalSource.nextPeriodMembershipCredits)
    ? normalSource.nextPeriodMembershipCredits
    : null
  const nextPeriodMembershipCredits = {
    enabled:
      typeof nextPeriodSource?.enabled === "boolean"
        ? nextPeriodSource.enabled
        : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.nextPeriodMembershipCredits.enabled,
    failedPaymentGraceDays: normalizePositiveIntInRange(
      nextPeriodSource?.failedPaymentGraceDays,
      DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.nextPeriodMembershipCredits.failedPaymentGraceDays,
      0,
      30
    ),
  }

  return {
    normal: {
      introOfferEligibility: normalizeIntroOfferEligibility(normalSource.introOfferEligibility),
      photoDisplay: normalizeBookingPhotoDisplay(normalSource.photoDisplay),
      enabledModes,
      defaultMode: legacy.defaultMode,
      defaultSelection,
      defaultPublicView:
        normalSource.defaultPublicView === "schedule" || normalSource.defaultPublicView === "guided"
          ? normalSource.defaultPublicView
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.defaultPublicView,
      publicViewToggleEnabled:
        typeof normalSource.publicViewToggleEnabled === "boolean"
          ? normalSource.publicViewToggleEnabled
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.publicViewToggleEnabled,
      buyCreditsOnlyEnabled:
        typeof normalSource.buyCreditsOnlyEnabled === "boolean"
          ? normalSource.buyCreditsOnlyEnabled
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.buyCreditsOnlyEnabled,
      bookingStartDate: normalizeDateOnly(normalSource.bookingStartDate),
      maxAdvanceBookingDays,
      memberMaxAdvanceBookingDays,
      nextPeriodMembershipCredits,
      publicAvailabilityDisplay:
        normalSource.publicAvailabilityDisplay === "low_only" ||
        normalSource.publicAvailabilityDisplay === "hidden" ||
        normalSource.publicAvailabilityDisplay === "exact"
          ? normalSource.publicAvailabilityDisplay
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.publicAvailabilityDisplay,
      lowAvailabilityThreshold: normalizePositiveIntInRange(
        normalSource.lowAvailabilityThreshold,
        DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.lowAvailabilityThreshold,
        1,
        99
      ),
      hideClassTypeNames:
        typeof normalSource.hideClassTypeNames === "boolean"
          ? normalSource.hideClassTypeNames
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.hideClassTypeNames,
      hideTeacherNames:
        typeof normalSource.hideTeacherNames === "boolean"
          ? normalSource.hideTeacherNames
          : DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.hideTeacherNames,
      hiddenClassTypeIds: normalizeStringList(normalSource.hiddenClassTypeIds),
      hiddenTeacherIds: normalizeStringList(normalSource.hiddenTeacherIds),
      subscriptionDiscountPercent: legacy.subscriptionDiscountPercent,
      subscriptionLabel: legacy.subscriptionLabel,
      subscriptionDescription: legacy.subscriptionDescription,
      packSizes: legacy.packSizes,
      packDiscountPercentBySize: legacy.packDiscountPercentBySize,
      autoRenewPackEnabled: legacy.autoRenewPackEnabled,
      singleOffers,
      subscriptionOffers,
      packOffers,
      introOffers,
      locationOverrides,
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

function mergeLocationOverride(
  base: StudioNormalBookingFlow,
  override: BookingFlowLocationOverride
): StudioNormalBookingFlow {
  const singleOffers = override.singleOffers && override.singleOffers.length > 0
    ? override.singleOffers
    : base.singleOffers
  const subscriptionOffers = mergeFixedPriceOverrides(base.subscriptionOffers, override.subscriptionOffers)
  const packOffers = mergeFixedPriceOverrides(base.packOffers, override.packOffers)
  const introOffers = mergeFixedPriceOverrides(base.introOffers, override.introOffers)
  const enabledModes =
    override.enabledModes && override.enabledModes.length > 0
      ? override.enabledModes
      : inferEnabledModes({
          explicit: base.enabledModes,
          singleOffers,
          subscriptionOffers,
          packOffers,
          introOffers,
        })
  const fallbackDefaultMode =
    override.defaultMode && enabledModes.includes(override.defaultMode)
      ? override.defaultMode
      : base.defaultMode
  const defaultSelection = normalizeDefaultSelection({
    source: override.defaultSelection,
    enabledModes,
    defaultModeFallback: fallbackDefaultMode,
    singleOffers,
    subscriptionOffers,
    packOffers,
    introOffers,
  })
  const legacy = deriveLegacyValues({
    enabledModes,
    defaultSelection,
    singleOffers,
    subscriptionOffers,
    packOffers,
    introOffers,
  })

  return {
    ...base,
    enabledModes,
    defaultMode: legacy.defaultMode,
    defaultSelection,
    defaultPublicView: base.defaultPublicView,
    publicViewToggleEnabled: base.publicViewToggleEnabled,
    buyCreditsOnlyEnabled: base.buyCreditsOnlyEnabled,
    bookingStartDate: base.bookingStartDate,
    maxAdvanceBookingDays: base.maxAdvanceBookingDays,
    memberMaxAdvanceBookingDays: base.memberMaxAdvanceBookingDays,
    nextPeriodMembershipCredits: base.nextPeriodMembershipCredits,
    publicAvailabilityDisplay: base.publicAvailabilityDisplay,
    lowAvailabilityThreshold: base.lowAvailabilityThreshold,
    hideClassTypeNames: base.hideClassTypeNames,
    hideTeacherNames: base.hideTeacherNames,
    hiddenClassTypeIds: base.hiddenClassTypeIds,
    hiddenTeacherIds: base.hiddenTeacherIds,
    subscriptionDiscountPercent: legacy.subscriptionDiscountPercent,
    subscriptionLabel: legacy.subscriptionLabel,
    subscriptionDescription: legacy.subscriptionDescription,
    packSizes: legacy.packSizes,
    packDiscountPercentBySize: legacy.packDiscountPercentBySize,
    autoRenewPackEnabled: legacy.autoRenewPackEnabled,
    singleOffers,
    subscriptionOffers,
    packOffers,
    introOffers,
  }
}

export function parseClassBookingFlowOverride(value: unknown): ClassBookingFlowOverride | null {
  const parsed = parseJsonish<Record<string, unknown>>(value)
  if (!parsed) return null

  const singleOffers = Array.isArray(parsed.singleOffers)
    ? normalizeSingleOffers(parsed.singleOffers)
    : null
  const subscriptionOffers = Array.isArray(parsed.subscriptionOffers)
    ? normalizeSubscriptionOffers(parsed.subscriptionOffers, parsed)
    : null
  const packOffers = Array.isArray(parsed.packOffers)
    ? normalizePackOffers(parsed.packOffers, parsed)
    : null
  const introOffers = Array.isArray(parsed.introOffers)
    ? normalizeIntroOffers(parsed.introOffers)
    : null
  const enabledModes = Array.isArray(parsed.enabledModes)
    ? normalizeModeList(parsed.enabledModes, [])
    : null
  const packSizes = packOffers
    ? Array.from(new Set(packOffers.map((offer) => offer.packSize))).sort((a, b) => a - b)
    : Array.isArray(parsed.packSizes)
      ? normalizePackSizes(parsed.packSizes, [])
      : null

  return {
    enabledModes,
    defaultMode: normalizeMode(parsed.defaultMode),
    defaultSelection: isRecord(parsed.defaultSelection)
      ? {
          mode: normalizeMode(parsed.defaultSelection.mode) || "single",
          offerId: normalizeOptionalText(parsed.defaultSelection.offerId),
        }
      : null,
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
    singleOffers,
    subscriptionOffers,
    packOffers,
    introOffers,
    locationOverrides: Array.isArray(parsed.locationOverrides)
      ? normalizeLocationOverrides(parsed.locationOverrides)
      : null,
    event: serializeClassEventSettings(parseClassEventSettings(parsed.event)),
    access: serializeClassAccessRules(parseClassAccessRules(parsed.access)),
  }
}

/** Whether a class override changes prices or options (the event ticks alone don't). */
export function classBookingFlowOverrideHasPricing(override: ClassBookingFlowOverride | null) {
  if (!override) return false
  return Object.entries(override).some(([key, entry]) => {
    if (key === "event" || key === "access") return false
    if (Array.isArray(entry)) return entry.length > 0
    if (entry && typeof entry === "object") return Object.keys(entry).length > 0
    return entry !== null && entry !== undefined
  })
}

/**
 * A class's "welcome offer can't be bought with this class" switch (class-access-rules.ts), applied
 * last so no studio, class or location setting can put the offer back. It takes the offer away the
 * same way it is taken away for a customer who can't have it. A class without the switch (every
 * class until a studio turns it on) gets its flow back untouched.
 */
function applyClassAccessRules(flow: StudioNormalBookingFlow, classOverride: unknown): StudioNormalBookingFlow {
  if (!classAccessRulesFromConfig(classOverride).noIntroOffer) return flow
  return applyClientBookingEligibility(flow, { introEligible: false })
}

export function resolveClassBookingFlow(args: {
  studioConfig: unknown
  classOverride?: unknown
}): StudioNormalBookingFlow {
  return applyClassAccessRules(resolveClassBookingFlowBeforeAccessRules(args), args.classOverride)
}

function resolveClassBookingFlowBeforeAccessRules(args: {
  studioConfig: unknown
  classOverride?: unknown
}): StudioNormalBookingFlow {
  const studioConfig = parseStudioBookingFlowConfig(args.studioConfig)
  const classOverride = parseClassBookingFlowOverride(args.classOverride)
  if (classOverride?.event?.isEvent) return resolveEventBookingFlow(args)
  if (!classOverride || !classBookingFlowOverrideHasPricing(classOverride)) {
    return studioConfig.normal
  }

  const singleOffers = classOverride.singleOffers && classOverride.singleOffers.length > 0
    ? classOverride.singleOffers
    : studioConfig.normal.singleOffers
  const subscriptionOffers = classOverride.subscriptionOffers && classOverride.subscriptionOffers.length > 0
    ? classOverride.subscriptionOffers
    : studioConfig.normal.subscriptionOffers
  const packOffers = classOverride.packOffers && classOverride.packOffers.length > 0
    ? classOverride.packOffers
    : studioConfig.normal.packOffers
  const introOffers = classOverride.introOffers && classOverride.introOffers.length > 0
    ? classOverride.introOffers
    : studioConfig.normal.introOffers
  const enabledModes =
    classOverride.enabledModes && classOverride.enabledModes.length > 0
      ? classOverride.enabledModes
      : inferEnabledModes({
          explicit: studioConfig.normal.enabledModes,
          singleOffers,
          subscriptionOffers,
          packOffers,
          introOffers,
        })
  const fallbackDefaultMode =
    classOverride.defaultMode && enabledModes.includes(classOverride.defaultMode)
      ? classOverride.defaultMode
      : studioConfig.normal.defaultMode
  const defaultSelection = normalizeDefaultSelection({
    source: classOverride.defaultSelection,
    enabledModes,
    defaultModeFallback: fallbackDefaultMode,
    singleOffers,
    subscriptionOffers,
    packOffers,
    introOffers,
  })
  const legacy = deriveLegacyValues({
    enabledModes,
    defaultSelection,
    singleOffers,
    subscriptionOffers,
    packOffers,
    introOffers,
  })

  return {
    enabledModes,
    defaultMode: legacy.defaultMode,
    defaultSelection,
    defaultPublicView: studioConfig.normal.defaultPublicView,
    publicViewToggleEnabled: studioConfig.normal.publicViewToggleEnabled,
    buyCreditsOnlyEnabled: studioConfig.normal.buyCreditsOnlyEnabled,
    bookingStartDate: studioConfig.normal.bookingStartDate,
    maxAdvanceBookingDays: studioConfig.normal.maxAdvanceBookingDays,
    memberMaxAdvanceBookingDays: studioConfig.normal.memberMaxAdvanceBookingDays,
    nextPeriodMembershipCredits: studioConfig.normal.nextPeriodMembershipCredits,
    publicAvailabilityDisplay: studioConfig.normal.publicAvailabilityDisplay,
    lowAvailabilityThreshold: studioConfig.normal.lowAvailabilityThreshold,
    hideClassTypeNames: studioConfig.normal.hideClassTypeNames,
    hideTeacherNames: studioConfig.normal.hideTeacherNames,
    hiddenClassTypeIds: studioConfig.normal.hiddenClassTypeIds,
    hiddenTeacherIds: studioConfig.normal.hiddenTeacherIds,
    subscriptionDiscountPercent:
      classOverride.subscriptionDiscountPercent ?? legacy.subscriptionDiscountPercent,
    subscriptionLabel: classOverride.subscriptionLabel || legacy.subscriptionLabel,
    subscriptionDescription:
      classOverride.subscriptionDescription || legacy.subscriptionDescription,
    packSizes: legacy.packSizes,
    packDiscountPercentBySize:
      classOverride.packDiscountPercentBySize
        ? normalizeDiscountMap(
            classOverride.packDiscountPercentBySize,
            legacy.packSizes,
            legacy.packDiscountPercentBySize
          )
        : legacy.packDiscountPercentBySize,
    autoRenewPackEnabled:
      classOverride.autoRenewPackEnabled ?? legacy.autoRenewPackEnabled,
    singleOffers,
    subscriptionOffers,
    packOffers,
    introOffers,
    locationOverrides:
      classOverride.locationOverrides && classOverride.locationOverrides.length > 0
        ? classOverride.locationOverrides
        : studioConfig.normal.locationOverrides,
  }
}

function findLocationOverride(
  overrides: BookingFlowLocationOverride[] | null | undefined,
  location: { locationId?: string | null; locationName?: string | null }
) {
  const locationId = normalizeOptionalText(location.locationId)
  const locationName = normalizeOptionalText(location.locationName)?.toLowerCase()
  if (!locationId && !locationName) return null
  return (overrides || []).find((entry) => {
    const overrideLocationId = normalizeOptionalText(entry.locationId)
    const overrideLocationName = normalizeOptionalText(entry.locationName)?.toLowerCase()
    return (locationId && overrideLocationId === locationId) || (locationName && overrideLocationName === locationName)
  }) || null
}

/** An event's one price option when the class type sets no drop-in offer of its own: the class price. */
export const EVENT_SINGLE_OFFER: BookingFlowSingleOffer = {
  id: "event-place",
  label: "Event",
  description: "One place at this event.",
  pricingMode: "classPrice",
  fixedPrice: null,
  discountPercent: null,
}

function eventFixedPriceOffer(offers: BookingFlowSingleOffer[] | null | undefined, preferredOfferId: string | null) {
  const fixed = (offers || []).filter(
    (offer) =>
      offer.pricingMode === "fixedPrice" &&
      typeof offer.fixedPrice === "number" &&
      Number.isFinite(offer.fixedPrice) &&
      offer.fixedPrice >= 0
  )
  return fixed.find((offer) => offer.id === preferredOfferId) || fixed[0] || null
}

/**
 * The booking flow for a class ticked "This is an event" (Charlie, 26 Sep): drop-in only, at the
 * event's own price, one price per event and location:
 *   1. the class type's own fixed price for this location, else
 *   2. the class type's own fixed-price drop-in offer, else
 *   3. the class type's price.
 * Discount offers ("Member -50%") never price an event, and the studio's single offers, location
 * prices and enabled modes never apply (an event is always bookable).
 */
export function resolveEventBookingFlow(args: {
  studioConfig: unknown
  classOverride?: unknown
  locationId?: string | null
  locationName?: string | null
}): StudioNormalBookingFlow {
  const studio = parseStudioBookingFlowConfig(args.studioConfig).normal
  const classOverride = parseClassBookingFlowOverride(args.classOverride)
  const classLocation = findLocationOverride(classOverride?.locationOverrides, args)
  const preferredOfferId = (selection: BookingFlowDefaultSelection | null | undefined) =>
    selection?.mode === "single" ? selection.offerId : null
  const offer =
    eventFixedPriceOffer(classLocation?.singleOffers, preferredOfferId(classLocation?.defaultSelection)) ||
    eventFixedPriceOffer(classOverride?.singleOffers, preferredOfferId(classOverride?.defaultSelection)) ||
    EVENT_SINGLE_OFFER
  const singleOffers = [offer]
  return {
    ...studio,
    enabledModes: ["single"],
    defaultMode: "single",
    defaultSelection: { mode: "single", offerId: offer.id },
    packSizes: [],
    packDiscountPercentBySize: {},
    autoRenewPackEnabled: false,
    singleOffers,
    subscriptionOffers: [],
    packOffers: [],
    introOffers: [],
    locationOverrides: [],
  }
}

/**
 * The price of one place that customers and staff see for a class: an event's own price (which
 * never depends on the studio's prices), otherwise the class type's price as before.
 */
export function classPlacePriceForDisplay(input: {
  classType: { price: number; bookingFlowConfig?: unknown }
  location?: { id?: string | null; name?: string | null } | null
}) {
  if (!parseClassBookingFlowOverride(input.classType.bookingFlowConfig)?.event?.isEvent) return input.classType.price
  return resolveEventSinglePrice({
    basePrice: input.classType.price,
    studioConfig: null,
    classOverride: input.classType.bookingFlowConfig,
    locationId: input.location?.id,
    locationName: input.location?.name,
  })
}

/** What one place at an event costs at each location (shown next to the event ticks). */
export function resolveEventPricesByLocation(args: {
  basePrice: number
  studioConfig: unknown
  classOverride?: unknown
  locations: readonly { id: string; name: string; currency?: string | null }[]
}) {
  return args.locations.map((location) => ({
    locationId: location.id,
    locationName: location.name,
    currency: location.currency || null,
    price: resolveEventSinglePrice({
      basePrice: args.basePrice,
      studioConfig: args.studioConfig,
      classOverride: args.classOverride,
      locationId: location.id,
      locationName: location.name,
    }),
  }))
}

/** The price of one place at an event at this location (the same rule the checkout charges). */
export function resolveEventSinglePrice(args: {
  basePrice: number
  studioConfig: unknown
  classOverride?: unknown
  locationId?: string | null
  locationName?: string | null
  offerId?: string | null
}) {
  return calculateBookingFlowPrice({
    basePrice: args.basePrice,
    bookingType: "single",
    flow: resolveEventBookingFlow(args),
    offerId: args.offerId,
  })
}

/**
 * The booking flow for a class at a location. Events get their own drop-in-only flow, so every
 * page and route that prices a class (web, embed, events box, app, payments) agrees on it.
 */
export function resolveClassBookingFlowForLocation(args: {
  studioConfig: unknown
  classOverride?: unknown
  locationId?: string | null
  locationName?: string | null
}): StudioNormalBookingFlow {
  if (parseClassBookingFlowOverride(args.classOverride)?.event?.isEvent) {
    return resolveEventBookingFlow(args)
  }
  // The location's prices are merged first: a location's own copy of the intro offer would
  // otherwise put it back after the class's switch had taken it away.
  const base = resolveClassBookingFlowBeforeAccessRules(args)
  const override = findLocationOverride(base.locationOverrides, args)
  return applyClassAccessRules(override ? mergeLocationOverride(base, override) : base, args.classOverride)
}

export function applyClientBookingEligibility(
  flow: StudioNormalBookingFlow,
  input: { introEligible: boolean }
): StudioNormalBookingFlow {
  if (input.introEligible || !flow.enabledModes.includes("intro")) return flow

  const enabledModes: BookingFlowMode[] = flow.enabledModes.filter(
    (mode) => mode !== "intro"
  )
  if (enabledModes.length === 0) enabledModes.push("single")
  const defaultMode = enabledModes.includes(flow.defaultSelection.mode)
    ? flow.defaultSelection.mode
    : enabledModes.includes("single")
      ? "single"
      : enabledModes[0]
  const selected = resolveBookingFlowOffer(
    flow,
    defaultMode,
    flow.defaultSelection.mode === defaultMode
      ? flow.defaultSelection.offerId
      : null
  )

  return {
    ...flow,
    enabledModes,
    defaultMode,
    defaultSelection: {
      mode: defaultMode,
      offerId: selected?.id || null,
    },
    introOffers: [],
  }
}

/** Which photos the members' booking pages show, from the studio's saved booking flow settings. */
export function getBookingPhotoDisplay(config: unknown): BookingPhotoDisplay {
  return parseStudioBookingFlowConfig(config).normal.photoDisplay || DEFAULT_BOOKING_PHOTO_DISPLAY
}

/**
 * A class's photo, or null when the studio chose no photos for it: an event follows the
 * "upcoming events" choice, any other class the "class types" choice.
 */
export function bookingClassPhoto(
  imageUrl: string | null | undefined,
  display: BookingPhotoDisplay,
  isEvent: boolean
): string | null {
  return (isEvent ? display.events : display.classTypes) ? imageUrl ?? null : null
}

/** The studio's intro offer rule, from its saved booking flow settings. */
export function getIntroOfferEligibility(config: unknown): IntroOfferEligibility {
  return parseStudioBookingFlowConfig(config).normal.introOfferEligibility || DEFAULT_INTRO_OFFER_ELIGIBILITY
}

export function sanitizeStudioBookingFlowConfigInput(
  value: unknown,
  options?: { existingValue?: unknown }
) {
  const parsed = parseJsonish<Record<string, unknown>>(value)
  const normalSource = isRecord(parsed?.normal) ? parsed.normal : null
  const hasBookingStartDate = Boolean(
    normalSource && Object.prototype.hasOwnProperty.call(normalSource, "bookingStartDate")
  )
  const bookingStartDate = normalSource?.bookingStartDate

  if (
    hasBookingStartDate &&
    bookingStartDate !== undefined &&
    bookingStartDate !== null &&
    !(typeof bookingStartDate === "string" && bookingStartDate.trim() === "") &&
    normalizeDateOnly(bookingStartDate) === null
  ) {
    throw new Error("Booking start date must be a valid date in YYYY-MM-DD format")
  }

  const sanitized = parseStudioBookingFlowConfig(value)
  if (hasBookingStartDate || !options) return sanitized

  return {
    ...sanitized,
    normal: {
      ...sanitized.normal,
      bookingStartDate: parseStudioBookingFlowConfig(options.existingValue).normal.bookingStartDate,
    },
  }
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

export function getBookingFlowOffers(flow: StudioNormalBookingFlow, bookingType: BookingFlowMode) {
  if (bookingType === "intro") return flow.introOffers
  if (bookingType === "single") return flow.singleOffers
  if (bookingType === "recurring") return flow.subscriptionOffers
  return flow.packOffers
}

export function resolveBookingFlowOffer(
  flow: StudioNormalBookingFlow,
  bookingType: BookingFlowMode,
  offerId?: string | null
) {
  const offers = getBookingFlowOffers(flow, bookingType)
  const defaultOfferId =
    flow.defaultSelection.mode === bookingType ? flow.defaultSelection.offerId : null
  return offers.find((offer) => offer.id === offerId) || offers.find((offer) => offer.id === defaultOfferId) || offers[0] || null
}

export function calculateBookingFlowPrice(args: {
  basePrice: number
  bookingType: BookingFlowMode
  flow: StudioNormalBookingFlow
  packSize?: number
  offerId?: string | null
}) {
  const basePrice = Number.isFinite(args.basePrice) ? args.basePrice : 0
  const offer = resolveBookingFlowOffer(args.flow, args.bookingType, args.offerId)

  if (args.bookingType === "recurring") {
    if (offer && "fixedPrice" in offer && offer.fixedPrice !== null && offer.fixedPrice !== undefined) {
      return offer.fixedPrice
    }
    const discountPercent = offer && "discountPercent" in offer ? (offer.discountPercent ?? args.flow.subscriptionDiscountPercent) : args.flow.subscriptionDiscountPercent
    return basePrice * (1 - discountPercent / 100)
  }

  if (args.bookingType === "pack" || args.bookingType === "intro") {
    if (offer && "fixedPrice" in offer && offer.fixedPrice !== null && offer.fixedPrice !== undefined) {
      return offer.fixedPrice
    }
    const selectedPackSize =
      offer && "packSize" in offer
        ? offer.packSize
        : args.packSize && args.flow.packSizes.includes(args.packSize)
          ? args.packSize
          : args.flow.packSizes[0] || 1
    const discountPercent =
      offer && "discountPercent" in offer
        ? (offer.discountPercent ?? args.flow.packDiscountPercentBySize[String(selectedPackSize)] ?? 0)
        : args.flow.packDiscountPercentBySize[String(selectedPackSize)] ?? 0
    return basePrice * selectedPackSize * (1 - discountPercent / 100)
  }

  if (offer && "pricingMode" in offer) {
    if (offer.pricingMode === "fixedPrice" && offer.fixedPrice !== null) {
      return offer.fixedPrice
    }
    if (offer.pricingMode === "discountPercent" && offer.discountPercent !== null) {
      return basePrice * (1 - offer.discountPercent / 100)
    }
  }

  return basePrice
}

export function isBookingTypeAllowed(flow: StudioNormalBookingFlow, bookingType: string): bookingType is BookingFlowMode {
  return (
    BOOKING_FLOW_MODES.includes(bookingType as BookingFlowMode) &&
    flow.enabledModes.includes(bookingType as BookingFlowMode) &&
    getBookingFlowOffers(flow, bookingType as BookingFlowMode).length > 0
  )
}

export function describeSubscriptionCadence(offer: BookingFlowSubscriptionOffer) {
  const unit = offer.billingInterval === "month" ? "month" : "week"
  if (offer.intervalCount === 1) return `Every ${unit}`
  return `Every ${offer.intervalCount} ${unit}s`
}
