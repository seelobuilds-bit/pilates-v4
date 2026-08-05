import { createHash } from "node:crypto"
import { normalizePaymentCurrency } from "./provider-types"

const MAX_VAULT_RENEWAL_ATTEMPTS = 4
const VAULT_RENEWAL_PLAN_KEYS = [
  "version",
  "kind",
  "studioId",
  "clientId",
  "vaultSubscriberId",
  "providerBillingAgreementId",
  "providerAccountId",
  "vaultPlanId",
  "interval",
  "amountMinor",
  "currency",
  "periodStart",
  "periodEnd",
  "attemptNumber",
  "scheduledFor",
  "originalFailureAt",
] as const

export type ProviderVaultRenewalPlan = Readonly<{
  version: 1
  kind: "provider_vault_renewal"
  studioId: string
  clientId: string
  vaultSubscriberId: string
  providerBillingAgreementId: string
  providerAccountId: string
  vaultPlanId: string
  interval: "monthly" | "quarterly" | "yearly"
  amountMinor: number
  currency: string
  periodStart: string
  periodEnd: string
  attemptNumber: 1 | 2 | 3 | 4
  scheduledFor: string
  originalFailureAt: string | null
}>

export class ProviderVaultRenewalPlanError extends Error {
  readonly code = "VAULT_RENEWAL_PLAN_INVALID"

  constructor(message: string) {
    super(message)
    this.name = "ProviderVaultRenewalPlanError"
  }
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`
}

function requiredString(value: unknown, field: string) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 500 ||
    /\p{Cc}/u.test(value)
  ) {
    throw new ProviderVaultRenewalPlanError(`${field} is invalid`)
  }
  return value.trim()
}

function exactIso(value: unknown, field: string) {
  const raw = requiredString(value, field)
  const date = new Date(raw)
  if (Number.isNaN(date.getTime()) || date.toISOString() !== raw) {
    throw new ProviderVaultRenewalPlanError(`${field} is invalid`)
  }
  return raw
}

export function vaultRenewalPeriodEnd(
  start: Date,
  interval: "monthly" | "quarterly" | "yearly"
) {
  const end = new Date(start)
  if (interval === "monthly") end.setMonth(end.getMonth() + 1)
  else if (interval === "quarterly") end.setMonth(end.getMonth() + 3)
  else end.setFullYear(end.getFullYear() + 1)
  return end
}

export function parseProviderVaultRenewalPlan(
  value: unknown
): ProviderVaultRenewalPlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProviderVaultRenewalPlanError(
      "Vault renewal settlement plan is missing"
    )
  }
  const record = value as Record<string, unknown>
  if (
    canonicalJson(Object.keys(record).sort()) !==
      canonicalJson([...VAULT_RENEWAL_PLAN_KEYS].sort()) ||
    record.version !== 1 ||
    record.kind !== "provider_vault_renewal"
  ) {
    throw new ProviderVaultRenewalPlanError(
      "Vault renewal settlement plan shape is invalid"
    )
  }
  if (
    record.interval !== "monthly" &&
    record.interval !== "quarterly" &&
    record.interval !== "yearly"
  ) {
    throw new ProviderVaultRenewalPlanError("Vault renewal interval is invalid")
  }
  if (
    !Number.isSafeInteger(record.amountMinor) ||
    Number(record.amountMinor) <= 0 ||
    !Number.isSafeInteger(record.attemptNumber) ||
    Number(record.attemptNumber) < 1 ||
    Number(record.attemptNumber) > MAX_VAULT_RENEWAL_ATTEMPTS
  ) {
    throw new ProviderVaultRenewalPlanError(
      "Vault renewal amount or attempt is invalid"
    )
  }
  const periodStart = exactIso(record.periodStart, "Vault renewal period start")
  const periodEnd = exactIso(record.periodEnd, "Vault renewal period end")
  const scheduledFor = exactIso(record.scheduledFor, "Vault renewal schedule")
  const originalFailureAt =
    record.originalFailureAt === null
      ? null
      : exactIso(record.originalFailureAt, "Vault first failure time")
  const expectedPeriodEnd = vaultRenewalPeriodEnd(
    new Date(periodStart),
    record.interval
  )
  if (
    expectedPeriodEnd.toISOString() !== periodEnd ||
    (Number(record.attemptNumber) === 1 && originalFailureAt !== null) ||
    (Number(record.attemptNumber) > 1 && originalFailureAt === null)
  ) {
    throw new ProviderVaultRenewalPlanError(
      "Vault renewal period or retry lineage is invalid"
    )
  }
  return Object.freeze({
    version: 1,
    kind: "provider_vault_renewal",
    studioId: requiredString(record.studioId, "Studio"),
    clientId: requiredString(record.clientId, "Client"),
    vaultSubscriberId: requiredString(
      record.vaultSubscriberId,
      "Vault subscriber"
    ),
    providerBillingAgreementId: requiredString(
      record.providerBillingAgreementId,
      "Provider billing agreement"
    ),
    providerAccountId: requiredString(
      record.providerAccountId,
      "Provider account"
    ),
    vaultPlanId: requiredString(record.vaultPlanId, "Vault plan"),
    interval: record.interval,
    amountMinor: Number(record.amountMinor),
    currency: normalizePaymentCurrency(record.currency),
    periodStart,
    periodEnd,
    attemptNumber: Number(record.attemptNumber) as 1 | 2 | 3 | 4,
    scheduledFor,
    originalFailureAt,
  })
}

export function hashProviderVaultRenewalPlan(plan: ProviderVaultRenewalPlan) {
  return createHash("sha256")
    .update(canonicalJson(parseProviderVaultRenewalPlan(plan)))
    .digest("hex")
}
