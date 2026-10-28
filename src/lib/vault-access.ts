import type { Prisma, VaultAudience } from "@prisma/client"
import { normalizeCurrencyCode } from "./currency-minor-units"

const CURRENT_VAULT_ACCESS_STATUSES = [
  "active",
  "cancelled",
  "past_due",
  "paused",
  "authentication_required",
  "payment_method_required",
  "manual_review",
  "broken",
] as const

const VISIBLE_VAULT_SUBSCRIPTION_STATUSES = [
  ...CURRENT_VAULT_ACCESS_STATUSES,
  "unpaid",
] as const

export type VaultStudioSessionIdentity = {
  role?: string | null
  studioId?: string | null
  teacherId?: string | null
}

/**
 * A Vault subscription grants access only while its paid/assigned period is
 * still current. `active` is not sufficient on its own because legacy and
 * interrupted billing paths can leave an expired row marked active.
 */
export function currentVaultSubscriptionAccessWhere(
  now = new Date()
): Prisma.VaultSubscriberWhereInput {
  return {
    status: { in: [...CURRENT_VAULT_ACCESS_STATUSES] },
    currentPeriodEnd: { gt: now },
  }
}

export function hasCurrentVaultSubscriptionAccess(
  subscription: { status: string; currentPeriodEnd: Date },
  now = new Date()
) {
  return (
    CURRENT_VAULT_ACCESS_STATUSES.includes(
      subscription.status as (typeof CURRENT_VAULT_ACCESS_STATUSES)[number]
    ) && subscription.currentPeriodEnd.getTime() > now.getTime()
  )
}

/** Billing-problem rows stay visible in account management even after access expires. */
export function visibleVaultSubscriptionsWhere(): Prisma.VaultSubscriberWhereInput {
  return { status: { in: [...VISIBLE_VAULT_SUBSCRIPTION_STATUSES] } }
}

export function sessionVaultAudience(
  identity: VaultStudioSessionIdentity
): VaultAudience | null {
  if (identity.role === "TEACHER" && identity.teacherId) return "TEACHERS"
  if (identity.role === "OWNER") return "STUDIO_OWNERS"
  return null
}

export function sessionCanOwnVaultAudience(
  identity: VaultStudioSessionIdentity,
  audience: VaultAudience
) {
  const expectedAudience = sessionVaultAudience(identity)
  return audience === "ALL" || (expectedAudience !== null && audience === expectedAudience)
}

export type VaultBillingInterval = "monthly" | "quarterly" | "yearly"

export function isVaultBillingInterval(value: unknown): value is VaultBillingInterval {
  return value === "monthly" || value === "quarterly" || value === "yearly"
}

export function vaultPlanPriceForInterval(
  plan: {
    monthlyPrice: number
    quarterlyPrice: number | null
    yearlyPrice: number | null
  },
  interval: VaultBillingInterval
) {
  if (interval === "monthly") return plan.monthlyPrice
  if (interval === "quarterly") return plan.quarterlyPrice
  return plan.yearlyPrice
}

/**
 * The currency a Vault plan is charged in: the one the request names, otherwise the studio's own
 * payment currency. Saving used to fall back to USD, which the studios' payment routes don't take,
 * so the Vault checkout refused every purchase from a plan saved on the owner's Subscription tab.
 */
export function vaultPlanCurrency(requested: unknown, studioCurrency: string | null | undefined) {
  const named = typeof requested === "string" ? requested.trim() : ""
  if (/^[A-Za-z]{3}$/.test(named)) return named.toUpperCase()
  return normalizeCurrencyCode(studioCurrency).toUpperCase()
}
