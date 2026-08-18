import { createHash, randomBytes } from "node:crypto"
import type {
  MembershipArrangementAction,
  MembershipArrangementCreditMode,
  Prisma,
} from "@prisma/client"
import { db } from "@/lib/db"
import {
  calculateBookingFlowPrice,
  getBookingFlowOffers,
  resolveClassBookingFlowForLocation,
  type BookingFlowSubscriptionOffer,
} from "@/lib/booking-flow-config"
import { toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { paymentProviderRuntimeEnvironment } from "./provider-platform-runtime"
import { resolvePaymentRouteFromDatabase } from "./payment-routing-service"
import { normalizePaymentCurrency } from "./provider-types"

const ARRANGEMENT_VERSION = 1 as const
const MAX_AMOUNT_MINOR = 10_000_000
const MAX_LINK_DAYS = 7
export const POTENTIALLY_LIVE_MEMBERSHIP_PLAN_STATUSES = [
  "active",
  "pending_payment",
  "billing",
  "past_due",
  "paused",
  "payment_method_required",
  "authentication_required",
  "manual_review",
] as const

export type MembershipCatalogueItem = Readonly<{
  key: string
  offerId: string
  offerLabel: string
  offerDescription: string
  locationId: string
  locationName: string
  classTypeId: string
  classTypeName: string
  currency: string
  amountMinor: number
  creditsPerInterval: number
  billingInterval: "week" | "month"
  billingIntervalCount: number
}>

export type MembershipPlanOfferIdentityCandidate = Readonly<{
  id: string
  locationId: string | null
  metadata: Prisma.JsonValue | null
  pricePerCycle: number | null
  currency: string
  creditsPerInterval: number | null
  billingInterval: string | null
  billingIntervalCount: number | null
}>

/**
 * A client may legitimately hold more than one membership at a location, but
 * may not accidentally restart the same catalogue offer twice. New plans have
 * an immutable offerId in metadata. Older plans pre-date that field, so they
 * fall back to the exact renewal economics rather than being treated as every
 * membership at that location.
 */
export function membershipPlanMatchesArrangementOffer(
  candidate: MembershipPlanOfferIdentityCandidate,
  offer: Pick<
    MembershipCatalogueItem,
    | "offerId"
    | "locationId"
    | "currency"
    | "amountMinor"
    | "creditsPerInterval"
    | "billingInterval"
    | "billingIntervalCount"
  >
) {
  if (candidate.locationId !== null && candidate.locationId !== offer.locationId) {
    return false
  }
  const metadata =
    candidate.metadata &&
    typeof candidate.metadata === "object" &&
    !Array.isArray(candidate.metadata)
      ? candidate.metadata
      : null
  const storedOfferId =
    typeof metadata?.offerId === "string" && metadata.offerId.trim()
      ? metadata.offerId.trim()
      : null
  if (storedOfferId) return storedOfferId === offer.offerId

  return (
    normalizePaymentCurrency(candidate.currency) ===
      normalizePaymentCurrency(offer.currency) &&
    typeof candidate.pricePerCycle === "number" &&
    Number.isFinite(candidate.pricePerCycle) &&
    toMinorCurrencyAmount(candidate.pricePerCycle, candidate.currency) ===
      offer.amountMinor &&
    candidate.creditsPerInterval === offer.creditsPerInterval &&
    candidate.billingInterval === offer.billingInterval &&
    candidate.billingIntervalCount === offer.billingIntervalCount
  )
}

export type MembershipArrangementSettlementPlan = Readonly<{
  version: typeof ARRANGEMENT_VERSION
  kind: "membership_arrangement"
  arrangementId: string
  studioId: string
  clientId: string
  locationId: string
  locationName: string
  classTypeId: string
  classTypeName: string
  action: MembershipArrangementAction
  creditMode: MembershipArrangementCreditMode
  offerId: string
  offerLabel: string
  offerDescription: string
  currency: string
  membershipAmountMinor: number
  historicAmountMinor: number
  totalAmountMinor: number
  historicReason: string | null
  creditsPerInterval: number
  billingInterval: "week" | "month"
  billingIntervalCount: number
  startsAt: string
  intervalEndsAt: string
  nextChargeAt: string
  existingPlanId: string | null
  existingPlanUpdatedAt: string | null
  preparedAt: string
  expiresAt: string
}>

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`
}

function requiredString(value: unknown, field: string, maximum = 500) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > maximum ||
    /[\0\r\n]/.test(value)
  ) {
    throw new Error(`${field} is invalid`)
  }
  return value.trim()
}

function requiredMinor(value: unknown, field: string, allowZero = false) {
  const amount = Number(value)
  if (
    !Number.isSafeInteger(amount) ||
    amount < (allowZero ? 0 : 1) ||
    amount > MAX_AMOUNT_MINOR
  ) {
    throw new Error(`${field} is invalid`)
  }
  return amount
}

function requiredPositiveInteger(value: unknown, field: string, maximum = 1_000) {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > maximum) {
    throw new Error(`${field} is invalid`)
  }
  return parsed
}

function canonicalDate(value: unknown, field: string) {
  const text = requiredString(value, field)
  const date = new Date(text)
  if (Number.isNaN(date.getTime()) || date.toISOString() !== text) {
    throw new Error(`${field} is invalid`)
  }
  return text
}

const PLAN_KEYS = [
  "version",
  "kind",
  "arrangementId",
  "studioId",
  "clientId",
  "locationId",
  "locationName",
  "classTypeId",
  "classTypeName",
  "action",
  "creditMode",
  "offerId",
  "offerLabel",
  "offerDescription",
  "currency",
  "membershipAmountMinor",
  "historicAmountMinor",
  "totalAmountMinor",
  "historicReason",
  "creditsPerInterval",
  "billingInterval",
  "billingIntervalCount",
  "startsAt",
  "intervalEndsAt",
  "nextChargeAt",
  "existingPlanId",
  "existingPlanUpdatedAt",
  "preparedAt",
  "expiresAt",
] as const

export function parseMembershipArrangementSettlementPlan(
  value: unknown
): MembershipArrangementSettlementPlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Membership arrangement plan is missing")
  }
  const record = value as Record<string, unknown>
  const actual = Object.keys(record).sort()
  const expected = [...PLAN_KEYS].sort()
  if (canonicalJson(actual) !== canonicalJson(expected)) {
    throw new Error("Membership arrangement plan contains unknown or missing fields")
  }
  if (record.version !== ARRANGEMENT_VERSION || record.kind !== "membership_arrangement") {
    throw new Error("Membership arrangement plan version is unsupported")
  }
  const actions: MembershipArrangementAction[] = [
    "RESTART_MEMBERSHIP",
    "COLLECT_HISTORIC_AND_RESTART",
    "COLLECT_HISTORIC_ONLY",
  ]
  const creditModes: MembershipArrangementCreditMode[] = [
    "GRANT_ON_PAYMENT",
    "ALREADY_APPLIED_NO_GRANT",
  ]
  if (!actions.includes(record.action as MembershipArrangementAction)) {
    throw new Error("Membership arrangement action is invalid")
  }
  if (!creditModes.includes(record.creditMode as MembershipArrangementCreditMode)) {
    throw new Error("Membership arrangement credit handling is invalid")
  }
  if (record.billingInterval !== "week" && record.billingInterval !== "month") {
    throw new Error("Membership arrangement billing interval is invalid")
  }
  const membershipAmountMinor = requiredMinor(
    record.membershipAmountMinor,
    "membershipAmountMinor",
    true
  )
  const historicAmountMinor = requiredMinor(
    record.historicAmountMinor,
    "historicAmountMinor",
    true
  )
  const totalAmountMinor = requiredMinor(record.totalAmountMinor, "totalAmountMinor")
  if (membershipAmountMinor + historicAmountMinor !== totalAmountMinor) {
    throw new Error("Membership arrangement amount breakdown is invalid")
  }
  if (
    record.action === "COLLECT_HISTORIC_ONLY" &&
    (membershipAmountMinor !== 0 || historicAmountMinor === 0)
  ) {
    throw new Error("Historic-only arrangement amounts are invalid")
  }
  if (
    record.action !== "COLLECT_HISTORIC_ONLY" &&
    membershipAmountMinor === 0
  ) {
    throw new Error("Restart arrangement membership amount is invalid")
  }
  const startsAt = canonicalDate(record.startsAt, "startsAt")
  const intervalEndsAt = canonicalDate(record.intervalEndsAt, "intervalEndsAt")
  const nextChargeAt = canonicalDate(record.nextChargeAt, "nextChargeAt")
  if (
    new Date(intervalEndsAt) <= new Date(startsAt) ||
    intervalEndsAt !== nextChargeAt
  ) {
    throw new Error("Membership arrangement period is invalid")
  }
  return Object.freeze({
    version: ARRANGEMENT_VERSION,
    kind: "membership_arrangement" as const,
    arrangementId: requiredString(record.arrangementId, "arrangementId"),
    studioId: requiredString(record.studioId, "studioId"),
    clientId: requiredString(record.clientId, "clientId"),
    locationId: requiredString(record.locationId, "locationId"),
    locationName: requiredString(record.locationName, "locationName"),
    classTypeId: requiredString(record.classTypeId, "classTypeId"),
    classTypeName: requiredString(record.classTypeName, "classTypeName"),
    action: record.action as MembershipArrangementAction,
    creditMode: record.creditMode as MembershipArrangementCreditMode,
    offerId: requiredString(record.offerId, "offerId"),
    offerLabel: requiredString(record.offerLabel, "offerLabel"),
    offerDescription:
      typeof record.offerDescription === "string"
        ? record.offerDescription.trim().slice(0, 2_000)
        : "",
    currency: normalizePaymentCurrency(requiredString(record.currency, "currency", 3)),
    membershipAmountMinor,
    historicAmountMinor,
    totalAmountMinor,
    historicReason:
      typeof record.historicReason === "string" && record.historicReason.trim()
        ? record.historicReason.trim().slice(0, 2_000)
        : null,
    creditsPerInterval: requiredPositiveInteger(
      record.creditsPerInterval,
      "creditsPerInterval"
    ),
    billingInterval: record.billingInterval,
    billingIntervalCount: requiredPositiveInteger(
      record.billingIntervalCount,
      "billingIntervalCount",
      120
    ),
    startsAt,
    intervalEndsAt,
    nextChargeAt,
    existingPlanId:
      typeof record.existingPlanId === "string"
        ? requiredString(record.existingPlanId, "existingPlanId")
        : null,
    existingPlanUpdatedAt:
      typeof record.existingPlanUpdatedAt === "string"
        ? canonicalDate(record.existingPlanUpdatedAt, "existingPlanUpdatedAt")
        : null,
    preparedAt: canonicalDate(record.preparedAt, "preparedAt"),
    expiresAt: canonicalDate(record.expiresAt, "expiresAt"),
  })
}

export function hashMembershipArrangementSettlementPlan(
  plan: MembershipArrangementSettlementPlan
) {
  return createHash("sha256").update(canonicalJson(plan)).digest("hex")
}

export function createMembershipArrangementToken() {
  const token = randomBytes(32).toString("base64url")
  return {
    token,
    hash: hashMembershipArrangementToken(token),
    lastFour: token.slice(-4),
  }
}

export function hashMembershipArrangementToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex")
}

export function addMembershipInterval(
  startsAt: Date,
  interval: "week" | "month",
  count: number
) {
  if (!Number.isSafeInteger(count) || count <= 0 || count > 120) {
    throw new Error("Membership interval count is invalid")
  }
  const result = new Date(startsAt)
  if (interval === "week") {
    result.setUTCDate(result.getUTCDate() + count * 7)
    return result
  }
  const day = result.getUTCDate()
  result.setUTCDate(1)
  result.setUTCMonth(result.getUTCMonth() + count)
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)
  ).getUTCDate()
  result.setUTCDate(Math.min(day, lastDay))
  return result
}

export function membershipStartDate(dateOnly: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
    throw new Error("Membership start date is invalid")
  }
  const date = new Date(`${dateOnly}T12:00:00.000Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateOnly) {
    throw new Error("Membership start date is invalid")
  }
  return date
}

function subscriptionOffer(value: unknown): value is BookingFlowSubscriptionOffer {
  return Boolean(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof (value as BookingFlowSubscriptionOffer).id === "string"
  )
}

export async function loadStudioMembershipCatalogue(studioId: string) {
  const environment = paymentProviderRuntimeEnvironment()
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      id: true,
      appConfig: { select: { bookingFlowConfig: true } },
      locations: {
        where: { isActive: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      },
      classTypes: {
        where: { isActive: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true, price: true, bookingFlowConfig: true },
      },
      paymentRoutes: {
        where: {
          environment,
          purpose: "ON_SESSION",
          status: "ACTIVE",
          OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: new Date() } }],
          AND: [
            { OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: new Date() } }] },
          ],
        },
        select: { locationId: true, currency: true },
      },
    },
  })
  if (!studio) throw new Error("Studio was not found")

  const globalCurrencies = new Set(
    studio.paymentRoutes
      .filter((route) => route.locationId === null)
      .map((route) => normalizePaymentCurrency(route.currency))
  )
  const items: MembershipCatalogueItem[] = []
  const warnings: string[] = []

  for (const location of studio.locations) {
    const scopedCurrencies = new Set(
      studio.paymentRoutes
        .filter((route) => route.locationId === location.id)
        .map((route) => normalizePaymentCurrency(route.currency))
    )
    const currencies = scopedCurrencies.size ? scopedCurrencies : globalCurrencies
    if (currencies.size !== 1) {
      warnings.push(
        `${location.name} needs exactly one active card-payment currency before membership links can be created.`
      )
      continue
    }
    const currency = [...currencies][0]
    try {
      const [paymentRoute, renewalRoute, setupRoute] = await Promise.all([
        resolvePaymentRouteFromDatabase({
          studioId,
          locationId: location.id,
          currency,
          purpose: "ON_SESSION",
          environment,
        }),
        resolvePaymentRouteFromDatabase({
          studioId,
          locationId: location.id,
          currency,
          purpose: "OFF_SESSION",
          environment,
        }),
        resolvePaymentRouteFromDatabase({
          studioId,
          locationId: location.id,
          currency,
          purpose: "SAVED_METHOD_SETUP",
          environment,
        }),
      ])
      if (
        paymentRoute.providerAccountId !== renewalRoute.providerAccountId ||
        paymentRoute.providerAccountId !== setupRoute.providerAccountId
      ) {
        warnings.push(
          `${location.name} must route the first payment, saved card and renewal to the same processor account.`
        )
        continue
      }
    } catch {
      warnings.push(
        `${location.name} needs matching first-payment, saved-card and renewal routes before membership links can be created.`
      )
      continue
    }
    for (const classType of studio.classTypes) {
      const flow = resolveClassBookingFlowForLocation({
        studioConfig: studio.appConfig?.bookingFlowConfig,
        classOverride: classType.bookingFlowConfig,
        locationId: location.id,
        locationName: location.name,
      })
      if (!flow.enabledModes.includes("recurring")) continue
      for (const candidate of getBookingFlowOffers(flow, "recurring")) {
        if (!subscriptionOffer(candidate)) continue
        const amountMinor = toMinorCurrencyAmount(
          calculateBookingFlowPrice({
            basePrice: classType.price,
            bookingType: "recurring",
            flow,
            offerId: candidate.id,
          }),
          currency
        )
        if (amountMinor <= 0 || amountMinor > MAX_AMOUNT_MINOR) continue
        items.push(
          Object.freeze({
            key: `${location.id}:${classType.id}:${candidate.id}:${currency}`,
            offerId: candidate.id,
            offerLabel: candidate.label,
            offerDescription: candidate.description,
            locationId: location.id,
            locationName: location.name,
            classTypeId: classType.id,
            classTypeName: classType.name,
            currency,
            amountMinor,
            creditsPerInterval: candidate.creditsPerInterval,
            billingInterval: candidate.billingInterval,
            billingIntervalCount: candidate.intervalCount,
          })
        )
      }
    }
  }

  const deduplicated = new Map<string, MembershipCatalogueItem>()
  for (const item of items) {
    const key = [
      item.locationId,
      item.classTypeId,
      item.offerId,
      item.currency,
      item.amountMinor,
      item.creditsPerInterval,
      item.billingInterval,
      item.billingIntervalCount,
    ].join(":")
    if (!deduplicated.has(key)) deduplicated.set(key, item)
  }
  return {
    items: [...deduplicated.values()].sort((a, b) =>
      `${a.locationName}:${a.amountMinor}:${a.offerLabel}`.localeCompare(
        `${b.locationName}:${b.amountMinor}:${b.offerLabel}`
      )
    ),
    warnings,
  }
}

export async function createMembershipArrangement(input: {
  studioId: string
  clientId: string
  createdByUserId: string
  catalogueKey: string
  action: MembershipArrangementAction
  creditMode: MembershipArrangementCreditMode
  historicAmountMinor: number
  historicReason?: string | null
  startsOn: string
  existingPlanId?: string | null
  oldBillingConfirmedStopped: boolean
  baseUrl: string
}) {
  const catalogue = await loadStudioMembershipCatalogue(input.studioId)
  const selected = catalogue.items.find((item) => item.key === input.catalogueKey)
  if (!selected) {
    throw new Error("Choose an available membership from the studio catalogue")
  }
  const client = await db.client.findFirst({
    where: { id: input.clientId, studioId: input.studioId, isActive: true },
    select: { id: true },
  })
  if (!client) throw new Error("Client was not found")

  const existingPlan = input.existingPlanId
    ? await db.clientBookingPlan.findFirst({
        where: {
          id: input.existingPlanId,
          studioId: input.studioId,
          clientId: input.clientId,
          kind: "MEMBERSHIP",
        },
        include: {
          providerBillingAgreements: {
            where: { status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] } },
            select: { id: true, billingMode: true, status: true },
          },
        },
      })
    : null
  if (input.existingPlanId && !existingPlan) {
    throw new Error("The membership being replaced was not found")
  }
  const action = input.action
  if (
    action !== "COLLECT_HISTORIC_ONLY" &&
    existingPlan?.locationId &&
    existingPlan.locationId !== selected.locationId
  ) {
    throw new Error(
      "The membership being replaced belongs to a different location. Choose the matching location membership."
    )
  }
  const potentiallyLivePlans =
    action === "COLLECT_HISTORIC_ONLY"
      ? []
      : await db.clientBookingPlan.findMany({
          where: {
            studioId: input.studioId,
            clientId: input.clientId,
            kind: "MEMBERSHIP",
            status: { in: [...POTENTIALLY_LIVE_MEMBERSHIP_PLAN_STATUSES] },
            OR: [
              { locationId: selected.locationId },
              { locationId: null },
            ],
          },
          select: {
            id: true,
            title: true,
            locationId: true,
            metadata: true,
            pricePerCycle: true,
            currency: true,
            creditsPerInterval: true,
            billingInterval: true,
            billingIntervalCount: true,
          },
        })
  const duplicateOfferPlan = potentiallyLivePlans.find(
    (candidate) =>
      candidate.id !== existingPlan?.id &&
      membershipPlanMatchesArrangementOffer(candidate, selected)
  )
  if (duplicateOfferPlan) {
    throw new Error(
      `Select the existing ${duplicateOfferPlan.title || "membership"} being replaced before creating another link for the same membership.`
    )
  }

  const oldPlanMayStillCharge = Boolean(
    existingPlan &&
      (existingPlan.stripeSubscriptionId ||
        existingPlan.autoRenew ||
        existingPlan.providerBillingAgreements.length > 0)
  )
  if (
    action !== "COLLECT_HISTORIC_ONLY" &&
    oldPlanMayStillCharge &&
    input.oldBillingConfirmedStopped !== true
  ) {
    throw new Error(
      "Confirm that the old membership billing has been stopped before preparing a replacement"
    )
  }

  const historicAmountMinor = requiredMinor(
    input.historicAmountMinor,
    "historicAmountMinor",
    true
  )
  const membershipAmountMinor =
    action === "COLLECT_HISTORIC_ONLY" ? 0 : selected.amountMinor
  if (action === "COLLECT_HISTORIC_ONLY" && historicAmountMinor <= 0) {
    throw new Error("Enter the exact historic amount being collected")
  }
  if (action === "RESTART_MEMBERSHIP" && historicAmountMinor !== 0) {
    throw new Error("Use the historic-and-restart option when collecting an older balance")
  }
  if (action === "COLLECT_HISTORIC_AND_RESTART" && historicAmountMinor <= 0) {
    throw new Error("Enter the exact historic amount being collected")
  }
  const historicReason = input.historicReason?.trim().slice(0, 2_000) || null
  if (historicAmountMinor > 0 && !historicReason) {
    throw new Error("Explain what the historic amount covers")
  }

  const requestedStartsAt = membershipStartDate(input.startsOn)
  const preparedAt = new Date()
  const today = preparedAt
  const earliest = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 1))
  const latest = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 31, 23, 59, 59))
  if (requestedStartsAt < earliest || requestedStartsAt > latest) {
    throw new Error("Membership start date must be today or within the next 31 days")
  }
  // Credits for a membership starting today must be usable immediately, not
  // delayed until the date-only noon anchor used for future periods.
  const startsAt =
    input.startsOn === preparedAt.toISOString().slice(0, 10)
      ? preparedAt
      : requestedStartsAt
  const intervalEndsAt = addMembershipInterval(
    startsAt,
    selected.billingInterval,
    selected.billingIntervalCount
  )
  const expiresAt = new Date(
    preparedAt.getTime() + MAX_LINK_DAYS * 24 * 60 * 60 * 1_000
  )
  const token = createMembershipArrangementToken()
  const totalAmountMinor = membershipAmountMinor + historicAmountMinor

  const created = await db.$transaction(async (tx) => {
    const inFlight = await tx.membershipArrangement.count({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        status: "PROCESSING",
      },
    })
    if (inFlight > 0) {
      throw new Error(
        "This client already has a payment being confirmed. Review it before creating another link."
      )
    }
    await tx.membershipArrangement.updateMany({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        status: { in: ["READY", "OPENED"] },
      },
      data: { status: "CANCELLED", cancelledAt: preparedAt },
    })
    const draft = await tx.membershipArrangement.create({
      data: {
        studioId: input.studioId,
        clientId: input.clientId,
        createdByUserId: input.createdByUserId,
        status: "READY",
        action,
        creditMode: input.creditMode,
        tokenHash: token.hash,
        tokenLastFour: token.lastFour,
        offerId: selected.offerId,
        offerLabel: selected.offerLabel,
        offerDescription: selected.offerDescription,
        currency: selected.currency,
        membershipAmountMinor,
        historicAmountMinor,
        totalAmountMinor,
        historicReason,
        creditsPerInterval: selected.creditsPerInterval,
        billingInterval: selected.billingInterval,
        billingIntervalCount: selected.billingIntervalCount,
        startsAt,
        intervalEndsAt,
        nextChargeAt: intervalEndsAt,
        locationId: selected.locationId,
        classTypeId: selected.classTypeId,
        existingPlanId: existingPlan?.id || null,
        oldBillingConfirmedStopped: input.oldBillingConfirmedStopped === true,
        expiresAt,
        offerSnapshot: selected as unknown as Prisma.InputJsonValue,
        existingPlanSnapshot: existingPlan
          ? ({
              id: existingPlan.id,
              updatedAt: existingPlan.updatedAt.toISOString(),
              status: existingPlan.status,
              title: existingPlan.title,
              pricePerCycle: existingPlan.pricePerCycle,
              currency: existingPlan.currency,
              nextChargeAt: existingPlan.nextChargeAt?.toISOString() || null,
            } satisfies Prisma.InputJsonObject)
          : undefined,
      },
    })
    return draft
  })

  const plan = parseMembershipArrangementSettlementPlan({
    version: ARRANGEMENT_VERSION,
    kind: "membership_arrangement",
    arrangementId: created.id,
    studioId: input.studioId,
    clientId: input.clientId,
    locationId: selected.locationId,
    locationName: selected.locationName,
    classTypeId: selected.classTypeId,
    classTypeName: selected.classTypeName,
    action,
    creditMode: input.creditMode,
    offerId: selected.offerId,
    offerLabel: selected.offerLabel,
    offerDescription: selected.offerDescription,
    currency: selected.currency,
    membershipAmountMinor,
    historicAmountMinor,
    totalAmountMinor,
    historicReason,
    creditsPerInterval: selected.creditsPerInterval,
    billingInterval: selected.billingInterval,
    billingIntervalCount: selected.billingIntervalCount,
    startsAt: startsAt.toISOString(),
    intervalEndsAt: intervalEndsAt.toISOString(),
    nextChargeAt: intervalEndsAt.toISOString(),
    existingPlanId: existingPlan?.id || null,
    existingPlanUpdatedAt: existingPlan?.updatedAt.toISOString() || null,
    preparedAt: preparedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  })
  const publicUrl = new URL(`/membership/arrangement/${token.token}`, input.baseUrl)
  if (publicUrl.protocol !== "https:" || publicUrl.username || publicUrl.password) {
    throw new Error("Membership arrangement public URL is not configured securely")
  }
  return { arrangement: created, token: token.token, publicUrl: publicUrl.toString(), plan }
}

export async function loadMembershipArrangementByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{32,100}$/.test(token)) return null
  const tokenHash = hashMembershipArrangementToken(token)
  const arrangement = await db.membershipArrangement.findUnique({
    where: { tokenHash },
    include: {
      studio: { select: { id: true, name: true, primaryColor: true, logoUrl: true } },
      client: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
      location: { select: { id: true, name: true } },
      payment: {
        select: {
          id: true,
          status: true,
          paymentOperations: {
            where: { type: "CREATE_PAYMENT" },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { status: true },
          },
        },
      },
      resultPlan: { select: { id: true, status: true, nextChargeAt: true } },
    },
  })
  if (!arrangement) return null
  if (
    arrangement.expiresAt <= new Date() &&
    (arrangement.status === "READY" || arrangement.status === "OPENED")
  ) {
    return db.membershipArrangement.update({
      where: { id: arrangement.id },
      data: { status: "EXPIRED" },
      include: {
        studio: { select: { id: true, name: true, primaryColor: true, logoUrl: true } },
        client: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
        location: { select: { id: true, name: true } },
        payment: {
          select: {
            id: true,
            status: true,
            paymentOperations: {
              where: { type: "CREATE_PAYMENT" },
              orderBy: { createdAt: "desc" },
              take: 1,
              select: { status: true },
            },
          },
        },
        resultPlan: { select: { id: true, status: true, nextChargeAt: true } },
      },
    })
  }
  if (arrangement.status === "READY") {
    return db.membershipArrangement.update({
      where: { id: arrangement.id },
      data: { status: "OPENED", openedAt: new Date() },
      include: {
        studio: { select: { id: true, name: true, primaryColor: true, logoUrl: true } },
        client: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
        location: { select: { id: true, name: true } },
        payment: {
          select: {
            id: true,
            status: true,
            paymentOperations: {
              where: { type: "CREATE_PAYMENT" },
              orderBy: { createdAt: "desc" },
              take: 1,
              select: { status: true },
            },
          },
        },
        resultPlan: { select: { id: true, status: true, nextChargeAt: true } },
      },
    })
  }
  return arrangement
}

export function settlementPlanFromArrangement(
  arrangement: Awaited<ReturnType<typeof loadMembershipArrangementByToken>>
) {
  if (!arrangement) throw new Error("Membership arrangement was not found")
  const offer = arrangement.offerSnapshot as Record<string, unknown>
  const existing = arrangement.existingPlanSnapshot as Record<string, unknown> | null
  return parseMembershipArrangementSettlementPlan({
    version: ARRANGEMENT_VERSION,
    kind: "membership_arrangement",
    arrangementId: arrangement.id,
    studioId: arrangement.studioId,
    clientId: arrangement.clientId,
    locationId: arrangement.locationId,
    locationName: requiredString(offer.locationName, "locationName"),
    classTypeId: arrangement.classTypeId,
    classTypeName: requiredString(offer.classTypeName, "classTypeName"),
    action: arrangement.action,
    creditMode: arrangement.creditMode,
    offerId: arrangement.offerId,
    offerLabel: arrangement.offerLabel,
    offerDescription: arrangement.offerDescription || "",
    currency: arrangement.currency,
    membershipAmountMinor: arrangement.membershipAmountMinor,
    historicAmountMinor: arrangement.historicAmountMinor,
    totalAmountMinor: arrangement.totalAmountMinor,
    historicReason: arrangement.historicReason,
    creditsPerInterval: arrangement.creditsPerInterval,
    billingInterval: arrangement.billingInterval,
    billingIntervalCount: arrangement.billingIntervalCount,
    startsAt: arrangement.startsAt.toISOString(),
    intervalEndsAt: arrangement.intervalEndsAt.toISOString(),
    nextChargeAt: arrangement.nextChargeAt.toISOString(),
    existingPlanId: arrangement.existingPlanId,
    existingPlanUpdatedAt:
      existing && typeof existing.updatedAt === "string" ? existing.updatedAt : null,
    preparedAt: arrangement.createdAt.toISOString(),
    expiresAt: arrangement.expiresAt.toISOString(),
  })
}
