import { normalizeCurrencyCode, toMinorCurrencyAmount } from "./currency-minor-units"
import {
  PROMOTION_PURCHASE_TYPES,
  PromotionError,
  type PromotionDiscountType,
  type PromotionPurchaseType,
} from "./promotions"

export type PromotionAdminFields = {
  name: string
  description: string | null
  discountType: PromotionDiscountType
  percentOff: number | null
  amountOffMinor: number | null
  currency: string | null
  minimumSubtotalMinor: number | null
  startsAt: Date | null
  endsAt: Date | null
  maxRedemptions: number | null
  maxRedemptionsPerClient: number
  newClientsOnly: boolean
  releaseOnFreeCancel: boolean
  appliesTo: PromotionPurchaseType[]
  locationIds: string[]
  classTypeIds: string[]
}

function optionalPositiveInteger(value: unknown, label: string) {
  if (value === null || value === undefined || value === "") return null
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new PromotionError("INVALID_PROMOTION", `${label} must be a positive whole number.`)
  }
  return parsed
}

function optionalDate(value: unknown, label: string) {
  if (value === null || value === undefined || value === "") return null
  if (typeof value !== "string") {
    throw new PromotionError("INVALID_PROMOTION", `${label} is invalid.`)
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new PromotionError("INVALID_PROMOTION", `${label} is invalid.`)
  }
  return parsed
}

function normalizedStringIds(value: unknown) {
  if (!Array.isArray(value)) return []
  return [...new Set(
    value
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim())
      .filter(Boolean)
  )]
}

export function parsePromotionAdminFields(body: Record<string, unknown>): PromotionAdminFields {
  const name = typeof body.name === "string" ? body.name.trim() : ""
  if (!name || name.length > 120) {
    throw new PromotionError(
      "INVALID_PROMOTION",
      "Promotion name is required and must be under 120 characters."
    )
  }

  const discountType = body.discountType === "AMOUNT_OFF"
    ? "AMOUNT_OFF"
    : body.discountType === "PERCENT_OFF"
      ? "PERCENT_OFF"
      : null
  if (!discountType) {
    throw new PromotionError("INVALID_PROMOTION", "Choose a percentage or fixed discount.")
  }

  const currency = normalizeCurrencyCode(typeof body.currency === "string" ? body.currency : undefined)
  const percentOff = discountType === "PERCENT_OFF" ? Number(body.percentOff) : null
  if (discountType === "PERCENT_OFF" && (!Number.isFinite(percentOff) || percentOff! <= 0 || percentOff! >= 100)) {
    throw new PromotionError(
      "INVALID_PROMOTION",
      "Percentage discounts must be greater than 0 and less than 100."
    )
  }

  const amountOffMinor = discountType === "AMOUNT_OFF"
    ? toMinorCurrencyAmount(Number(body.amountOffMajor), currency)
    : null
  if (discountType === "AMOUNT_OFF" && (!amountOffMinor || amountOffMinor <= 0)) {
    throw new PromotionError("INVALID_PROMOTION", "Fixed discount amount must be greater than zero.")
  }

  const minimumSubtotalMinor = body.minimumSubtotalMajor === null
    || body.minimumSubtotalMajor === undefined
    || body.minimumSubtotalMajor === ""
    ? null
    : toMinorCurrencyAmount(Number(body.minimumSubtotalMajor), currency)
  if (minimumSubtotalMinor !== null && (!Number.isSafeInteger(minimumSubtotalMinor) || minimumSubtotalMinor <= 0)) {
    throw new PromotionError("INVALID_PROMOTION", "Minimum spend must be greater than zero.")
  }

  const startsAt = optionalDate(body.startsAt, "Start date")
  const endsAt = optionalDate(body.endsAt, "End date")
  if (startsAt && endsAt && endsAt <= startsAt) {
    throw new PromotionError("INVALID_PROMOTION", "End date must be after the start date.")
  }

  const maxRedemptions = optionalPositiveInteger(body.maxRedemptions, "Total redemption limit")
  const maxRedemptionsPerClient = optionalPositiveInteger(body.maxRedemptionsPerClient, "Per-client limit") || 1
  const appliesTo = normalizedStringIds(body.appliesTo).filter((entry) =>
    PROMOTION_PURCHASE_TYPES.includes(entry as PromotionPurchaseType)
  ) as PromotionPurchaseType[]
  if (appliesTo.length === 0) {
    throw new PromotionError("INVALID_PROMOTION", "Select at least one eligible purchase type.")
  }

  return {
    name,
    description: typeof body.description === "string"
      ? body.description.trim().slice(0, 500) || null
      : null,
    discountType,
    percentOff,
    amountOffMinor,
    currency: discountType === "AMOUNT_OFF" ? currency : null,
    minimumSubtotalMinor,
    startsAt,
    endsAt,
    maxRedemptions,
    maxRedemptionsPerClient,
    newClientsOnly: body.newClientsOnly === true,
    // Only matters when the code makes a drop-in class free; on unless the studio turns it off.
    releaseOnFreeCancel: body.releaseOnFreeCancel !== false,
    appliesTo,
    locationIds: normalizedStringIds(body.locationIds),
    classTypeIds: normalizedStringIds(body.classTypeIds),
  }
}
