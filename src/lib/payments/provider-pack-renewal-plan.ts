import { createHash } from "node:crypto"
import { normalizePaymentCurrency } from "./provider-types"

export const PROVIDER_PACK_RENEWAL_PLAN_VERSION = 1 as const

export type ProviderPackRenewalPlan = Readonly<{
  version: typeof PROVIDER_PACK_RENEWAL_PLAN_VERSION
  kind: "PROVIDER_PACK_RENEWAL"
  studioId: string
  clientId: string
  planId: string
  providerBillingAgreementId: string
  locationId: string | null
  cycleAnchor: string
  amountMinor: number
  currency: string
  credits: number
  expiresAfterDays: number | null
}>

const PLAN_KEYS = [
  "version",
  "kind",
  "studioId",
  "clientId",
  "planId",
  "providerBillingAgreementId",
  "locationId",
  "cycleAnchor",
  "amountMinor",
  "currency",
  "credits",
  "expiresAfterDays",
] as const

function requiredReference(value: unknown, field: string) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 255 ||
    /\p{Cc}/u.test(value)
  ) {
    throw new Error(`${field} is invalid`)
  }
  return value.trim()
}

function positiveInteger(value: unknown, field: string, maximum: number) {
  if (!Number.isSafeInteger(value) || Number(value) <= 0 || Number(value) > maximum) {
    throw new Error(`${field} is invalid`)
  }
  return Number(value)
}

export function parseProviderPackRenewalPlan(
  value: unknown
): ProviderPackRenewalPlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Provider pack renewal plan is missing")
  }
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  const expected = [...PLAN_KEYS].sort()
  if (
    keys.length !== expected.length ||
    expected.some((key, index) => key !== keys[index])
  ) {
    // Keeping an exact field set makes a stored operation an immutable settlement plan,
    // rather than an open-ended bag of metadata.
    throw new Error("Provider pack renewal plan fields are invalid")
  }
  if (
    record.version !== PROVIDER_PACK_RENEWAL_PLAN_VERSION ||
    record.kind !== "PROVIDER_PACK_RENEWAL"
  ) {
    throw new Error("Provider pack renewal plan version is unsupported")
  }
  const cycleAnchor = requiredReference(record.cycleAnchor, "cycleAnchor")
  const parsedCycleAnchor = new Date(cycleAnchor)
  if (
    Number.isNaN(parsedCycleAnchor.getTime()) ||
    parsedCycleAnchor.toISOString() !== cycleAnchor
  ) {
    throw new Error("cycleAnchor is invalid")
  }
  if (record.locationId !== null && typeof record.locationId !== "string") {
    throw new Error("locationId is invalid")
  }
  if (record.expiresAfterDays !== null && !Number.isSafeInteger(record.expiresAfterDays)) {
    throw new Error("expiresAfterDays is invalid")
  }
  const expiresAfterDays =
    record.expiresAfterDays === null
      ? null
      : positiveInteger(record.expiresAfterDays, "expiresAfterDays", 3_650)

  return {
    version: PROVIDER_PACK_RENEWAL_PLAN_VERSION,
    kind: "PROVIDER_PACK_RENEWAL",
    studioId: requiredReference(record.studioId, "studioId"),
    clientId: requiredReference(record.clientId, "clientId"),
    planId: requiredReference(record.planId, "planId"),
    providerBillingAgreementId: requiredReference(
      record.providerBillingAgreementId,
      "providerBillingAgreementId"
    ),
    locationId:
      record.locationId === null
        ? null
        : requiredReference(record.locationId, "locationId"),
    cycleAnchor,
    amountMinor: positiveInteger(record.amountMinor, "amountMinor", 10_000_000),
    currency: normalizePaymentCurrency(
      requiredReference(record.currency, "currency")
    ),
    credits: positiveInteger(record.credits, "credits", 1_000),
    expiresAfterDays,
  }
}

export function buildProviderPackRenewalPlan(
  input: Omit<ProviderPackRenewalPlan, "version" | "kind">
) {
  return parseProviderPackRenewalPlan({
    version: PROVIDER_PACK_RENEWAL_PLAN_VERSION,
    kind: "PROVIDER_PACK_RENEWAL",
    ...input,
  })
}

function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null"
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`
  }
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
      .join(",")}}`
  }
  return JSON.stringify(value)
}

export function hashProviderPackRenewalPlan(plan: ProviderPackRenewalPlan) {
  return createHash("sha256").update(canonicalJson(plan)).digest("hex")
}

export function providerPackRenewalOperationKey(plan: {
  planId: string
  cycleAnchor: string
}) {
  return `pack-renewal:${plan.planId}:${plan.cycleAnchor}`
}

export function providerPackRenewalRequestPayload(
  plan: ProviderPackRenewalPlan
) {
  return {
    version: 1,
    purpose: "PROVIDER_PACK_RENEWAL",
    plan,
    planHash: hashProviderPackRenewalPlan(plan),
  } as const
}

export function parseProviderPackRenewalRequestMetadata(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const outer = value as Record<string, unknown>
  const context = outer.context
  if (
    outer.version !== 1 ||
    outer.purpose !== "CURRENT_SCHEDULED_RENEWAL" ||
    !context ||
    typeof context !== "object" ||
    Array.isArray(context)
  ) {
    return null
  }
  const local = context as Record<string, unknown>
  if (
    local.version !== 1 ||
    local.purpose !== "PROVIDER_PACK_RENEWAL" ||
    typeof local.planHash !== "string"
  ) {
    return null
  }
  try {
    const plan = parseProviderPackRenewalPlan(local.plan)
    if (hashProviderPackRenewalPlan(plan) !== local.planHash) return null
    return { plan, planHash: local.planHash }
  } catch {
    return null
  }
}
