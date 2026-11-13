import { MIN_PROMOTION_PAYMENT_MINOR } from "./promotions"
import { normalizeCurrencyCode, toMajorCurrencyAmount, toMinorCurrencyAmount } from "./currency-minor-units"
import {
  SPECIAL_OFFER_MAX_CREDITS,
  SPECIAL_OFFER_MAX_VALIDITY_DAYS,
  SPECIAL_OFFER_UNLIMITED_MAX_DAYS,
  unlimitedOfferCredits,
  SpecialOfferError,
  type SpecialOfferAudienceValue,
  type SpecialOfferPrice,
} from "./special-offers"
import { formatCurrency } from "./utils"

export type SpecialOfferAdminFields = {
  name: string
  description: string | null
  credits: number
  validityDays: number | null
  /** "Unlimited classes for validityDays days": credits are then worked out, not typed. */
  unlimited: boolean
  classTypeIds: string[]
  prices: SpecialOfferPrice[]
  startsAt: Date | null
  endsAt: Date | null
  maxRedemptions: number | null
  maxRedemptionsPerClient: number
  audience: SpecialOfferAudienceValue
  segmentIds: string[]
  /** Bought without picking a class: the customer pays, then books with the credits later. */
  creditsOnly: boolean
  /** Only customers with no earlier booking at the studio (the discount code rule). */
  newClientsOnly: boolean
}

export type SpecialOfferAdminScope = {
  // Every active location with the currency it charges in.
  locations: Array<{ id: string; name: string; currency: string }>
  classTypeIds: string[]
  segmentIds: string[]
}

function invalid(message: string): never {
  throw new SpecialOfferError("INVALID_OFFER", message)
}

function wholeNumber(value: unknown, label: string, options: { min: number; max: number; optional?: boolean }) {
  if (value === null || value === undefined || value === "") {
    if (options.optional) return null
    invalid(`${label} is required.`)
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < options.min || parsed > options.max) {
    invalid(`${label} must be a whole number from ${options.min} to ${options.max}.`)
  }
  return parsed
}

function optionalDate(value: unknown, label: string) {
  if (value === null || value === undefined || value === "") return null
  if (typeof value !== "string") invalid(`${label} is invalid.`)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) invalid(`${label} is invalid.`)
  return parsed
}

function stringIds(value: unknown) {
  if (!Array.isArray(value)) return []
  return [...new Set(
    value
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim())
      .filter(Boolean)
  )]
}

/** Checks the staff form. Prices come in as major units per location and are stored in that location's currency. */
export function parseSpecialOfferAdminFields(
  body: Record<string, unknown>,
  scope: SpecialOfferAdminScope
): SpecialOfferAdminFields {
  const name = typeof body.name === "string" ? body.name.trim() : ""
  if (!name) invalid("Give the offer a name. Customers see it on the offer page.")
  if (name.length > 80) invalid("Keep the offer name under 80 characters.")
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 500) || null : null

  const unlimited = body.unlimited === true
  let credits: number
  let validityDays: number | null
  if (unlimited) {
    // Unlimited only makes sense for a set time: "unlimited classes for 14 days".
    validityDays = wholeNumber(body.validityDays, "Days of unlimited classes", {
      min: 1,
      max: SPECIAL_OFFER_UNLIMITED_MAX_DAYS,
      optional: true,
    })
    if (!validityDays) invalid("Say how many days the unlimited classes last, for example 14.")
    credits = unlimitedOfferCredits(validityDays)
  } else {
    credits = wholeNumber(body.credits, "Classes included", { min: 1, max: SPECIAL_OFFER_MAX_CREDITS })!
    validityDays = wholeNumber(body.validityDays, "Days the classes last", {
      min: 1,
      max: SPECIAL_OFFER_MAX_VALIDITY_DAYS,
      optional: true,
    })
  }

  const locationsById = new Map(scope.locations.map((location) => [location.id, location]))
  const rawPrices = Array.isArray(body.prices) ? body.prices : []
  const prices: SpecialOfferPrice[] = []
  for (const entry of rawPrices) {
    if (!entry || typeof entry !== "object") continue
    const record = entry as Record<string, unknown>
    const locationId = typeof record.locationId === "string" ? record.locationId.trim() : ""
    const amountValue = record.amountMajor
    if (!locationId || amountValue === null || amountValue === undefined || amountValue === "") continue
    const location = locationsById.get(locationId)
    if (!location) invalid("One of the locations isn't part of this studio. Refresh and try again.")
    if (prices.some((price) => price.locationId === locationId)) continue
    const currency = normalizeCurrencyCode(location.currency)
    const amountMajor = Number(amountValue)
    const amountMinor = Number.isFinite(amountMajor) ? toMinorCurrencyAmount(amountMajor, currency) : NaN
    if (!Number.isSafeInteger(amountMinor) || amountMinor < MIN_PROMOTION_PAYMENT_MINOR) {
      invalid(
        `The price at ${location.name} must be at least ${formatCurrency(toMajorCurrencyAmount(MIN_PROMOTION_PAYMENT_MINOR, currency), currency, "en-IE")}.`
      )
    }
    prices.push({ locationId, amountMinor, currency })
  }
  if (prices.length === 0) invalid("Set a price for at least one location. Locations without a price aren't offered.")

  const startsAt = optionalDate(body.startsAt, "Start date")
  const endsAt = optionalDate(body.endsAt, "End date")
  if (startsAt && endsAt && endsAt <= startsAt) invalid("The end date must be after the start date.")

  const maxRedemptions = wholeNumber(body.maxRedemptions, "Total uses", { min: 1, max: 100_000, optional: true })
  const maxRedemptionsPerClient =
    wholeNumber(body.maxRedemptionsPerClient, "Uses per customer", { min: 1, max: 50, optional: true }) || 1

  const audience: SpecialOfferAudienceValue = body.audience === "RECIPIENTS" ? "RECIPIENTS" : "ANYONE"
  const classTypeIds = stringIds(body.classTypeIds)
  if (classTypeIds.some((id) => !scope.classTypeIds.includes(id))) {
    invalid("One of the class types isn't part of this studio. Refresh and try again.")
  }
  const creditsOnly = body.creditsOnly === true
  const newClientsOnly = body.newClientsOnly === true
  const segmentIds = audience === "RECIPIENTS" ? stringIds(body.segmentIds) : []
  if (segmentIds.some((id) => !scope.segmentIds.includes(id))) {
    invalid("One of the customer groups isn't part of this studio. Refresh and try again.")
  }

  return {
    name,
    description,
    credits,
    validityDays,
    unlimited,
    classTypeIds,
    prices,
    startsAt,
    endsAt,
    maxRedemptions,
    maxRedemptionsPerClient,
    audience,
    segmentIds,
    creditsOnly,
    newClientsOnly,
  }
}
