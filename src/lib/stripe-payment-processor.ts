import type Stripe from "stripe"
import { getBackupStripe, getStripe } from "./stripe"
import {
  resolveStripeAccountFromStudio,
  resolveStripeCurrencyFromStudio,
  type StudioStripeRoutingSource,
} from "./studio-stripe-accounts"

export const STRIPE_PROCESSOR_PRIMARY = "PRIMARY" as const
export const STRIPE_PROCESSOR_BACKUP = "BACKUP" as const

export type StripeProcessor =
  | typeof STRIPE_PROCESSOR_PRIMARY
  | typeof STRIPE_PROCESSOR_BACKUP

export type StripePaymentRoute = {
  processor: StripeProcessor
  accountScopeId: string | null
  connectedAccountId: string | null
  publishableKey: string
  currency: string
  label: string
  chargesEnabled: boolean
  source: "backup" | "primary"
}

type BackupRoutableStudio = StudioStripeRoutingSource & {
  subdomain?: string | null
  backupStripeEnabled: boolean
}

export type StripeRuntime = {
  processor: StripeProcessor
  stripe: Stripe
  accountScopeId: string | null
  connectedAccountId: string | null
  publishableKey: string
}

const BACKUP_OWNERSHIP_CACHE_MS = 5 * 60 * 1000
let backupOwnershipVerification:
  | {
      cacheKey: string
      expiresAt: number
      promise: Promise<void>
    }
  | null = null

export function isBackupStripeMasterEnabled() {
  return process.env.STRIPE_BACKUP_ENABLED === "true"
}

export function isBackupStripeRequestedForStudio(studio: {
  backupStripeEnabled: boolean
}) {
  return isBackupStripeMasterEnabled() && studio.backupStripeEnabled === true
}

export function getBackupStripeConfiguration() {
  const accountId = String(process.env.STRIPE_BACKUP_ACCOUNT_ID || "").trim()
  const publishableKey = String(process.env.STRIPE_BACKUP_PUBLISHABLE_KEY || "").trim()
  const secretKey = String(process.env.STRIPE_BACKUP_SECRET_KEY || "").trim()
  const webhookSecret = String(process.env.STRIPE_BACKUP_WEBHOOK_SECRET || "").trim()
  const runtimeErrors: string[] = []
  const chargeErrors: string[] = []
  const webhookErrors: string[] = []

  if (!/^acct_[A-Za-z0-9]+$/.test(accountId)) {
    runtimeErrors.push("STRIPE_BACKUP_ACCOUNT_ID must be the standalone Stripe account ID")
  }
  if (!secretKey.startsWith("sk_")) {
    runtimeErrors.push("STRIPE_BACKUP_SECRET_KEY is missing or invalid")
  }
  if (!publishableKey.startsWith("pk_")) {
    chargeErrors.push("STRIPE_BACKUP_PUBLISHABLE_KEY is missing or invalid")
  }
  if (!webhookSecret.startsWith("whsec_")) {
    webhookErrors.push("STRIPE_BACKUP_WEBHOOK_SECRET is missing or invalid")
  }
  const publishableIsLive = publishableKey.startsWith("pk_live_")
  const secretIsLive = secretKey.startsWith("sk_live_")
  if (publishableKey && secretKey && publishableIsLive !== secretIsLive) {
    chargeErrors.push("Backup Stripe publishable and secret keys must use the same mode")
  }
  if (process.env.VERCEL_ENV === "production" && (!publishableIsLive || !secretIsLive)) {
    chargeErrors.push("Production backup Stripe credentials must use live mode")
  }

  chargeErrors.unshift(...runtimeErrors)
  webhookErrors.unshift(...runtimeErrors)

  return {
    accountId,
    publishableKey,
    secretKey,
    webhookSecret,
    runtimeReady: runtimeErrors.length === 0,
    chargeReady: chargeErrors.length === 0 && webhookErrors.length === 0,
    webhookReady: webhookErrors.length === 0,
    runtimeErrors,
    chargeErrors: [...chargeErrors, ...webhookErrors.filter((error) => !chargeErrors.includes(error))],
    webhookErrors,
  }
}

export function isBackupStripeEnabledForStudio(studio: {
  backupStripeEnabled: boolean
}) {
  // The standalone backup account is not owned by the studio. Keep its
  // runtime available only for historical reconciliation, refunds, and
  // webhook verification; it must never be advertised as a new-payment rail.
  void studio
  return false
}

export function isStripeProcessorChargeEnabledForStudio(
  processorValue: unknown,
  studio: { backupStripeEnabled: boolean; stripeChargesEnabled?: boolean | null }
) {
  const processor = normalizeStripeProcessor(processorValue)
  if (processor === STRIPE_PROCESSOR_BACKUP) {
    // The standalone fallback is deliberately a short-lived, one-time charge
    // rail. Never let stored BACKUP plans run unattended card-on-file rebills:
    // they would otherwise wake during a later outage and could double-charge
    // a client who has already returned to their PRIMARY membership.
    return false
  }

  // Do not let an existing primary membership or pack rebill while HQ has
  // deliberately moved new attempts for this studio to the backup processor.
  if (isBackupStripeRequestedForStudio(studio)) return false
  return studio.stripeChargesEnabled === true
}

export function resolveStripePaymentRoute(
  studio: BackupRoutableStudio,
  options: { locationId?: string | null; currency?: string | null } = {}
): StripePaymentRoute {
  const primaryAccount = resolveStripeAccountFromStudio(studio, options)
  const intendedCurrency = resolveStripeCurrencyFromStudio(studio, options)

  if (isBackupStripeRequestedForStudio(studio)) {
    const backup = getBackupStripeConfiguration()
    return {
      processor: STRIPE_PROCESSOR_BACKUP,
      accountScopeId: backup.accountId || null,
      connectedAccountId: null,
      publishableKey: backup.publishableKey,
      currency: intendedCurrency,
      label: "Temporary backup processor",
      chargesEnabled: false,
      source: "backup",
    }
  }

  return {
    processor: STRIPE_PROCESSOR_PRIMARY,
    accountScopeId: primaryAccount.accountId,
    connectedAccountId: primaryAccount.accountId,
    publishableKey: String(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || ""),
    currency: primaryAccount.currency,
    label: primaryAccount.label,
    chargesEnabled: Boolean(primaryAccount.accountId && primaryAccount.chargesEnabled),
    source: "primary",
  }
}

export function assertStripePaymentRouteCanCharge(route: StripePaymentRoute) {
  if (route.processor === STRIPE_PROCESSOR_BACKUP) {
    throw new Error(
      "The platform backup Stripe account is read-only; this studio must select a studio-owned payment account"
    )
  }

  if (!route.accountScopeId || !route.publishableKey || !route.chargesEnabled) {
    throw new Error("This studio has not set up payments for the selected location yet")
  }
}

export function assertBackupStripeAccountOwnership(
  account: { id: string; charges_enabled: boolean },
  expectedAccountId: string
) {
  if (account.id !== expectedAccountId) {
    throw new Error(
      `Backup Stripe secret belongs to ${account.id}, not configured account ${expectedAccountId}`
    )
  }
  if (!account.charges_enabled) {
    throw new Error("Backup Stripe account is not currently enabled for charges")
  }
}

async function verifyBackupStripeAccountOwnership(accountScopeId: string | null | undefined) {
  const backup = getBackupStripeConfiguration()
  if (!backup.chargeReady) {
    throw new Error(`Backup Stripe is enabled but incomplete: ${backup.chargeErrors.join("; ")}`)
  }
  if (!accountScopeId || accountScopeId !== backup.accountId) {
    throw new Error("Backup Stripe account does not match the account selected for this payment")
  }

  const cacheKey = `${backup.accountId}:${backup.secretKey}`
  const now = Date.now()
  if (
    backupOwnershipVerification?.cacheKey === cacheKey &&
    backupOwnershipVerification.expiresAt > now
  ) {
    return backupOwnershipVerification.promise
  }

  const promise = (async () => {
    const account = await getBackupStripe().accounts.retrieve()
    assertBackupStripeAccountOwnership(account, backup.accountId)
  })()

  backupOwnershipVerification = {
    cacheKey,
    expiresAt: now + BACKUP_OWNERSHIP_CACHE_MS,
    promise,
  }

  try {
    await promise
  } catch (error) {
    if (backupOwnershipVerification?.promise === promise) {
      backupOwnershipVerification = null
    }
    throw error
  }
}

export async function verifyStripePaymentRouteCanCharge(route: StripePaymentRoute) {
  assertStripePaymentRouteCanCharge(route)
  if (route.processor === STRIPE_PROCESSOR_BACKUP) {
    await verifyBackupStripeAccountOwnership(route.accountScopeId)
  }
}

export async function verifyStripeProcessorCanCharge(
  processorValue: unknown,
  accountScopeId: string | null | undefined
) {
  if (normalizeStripeProcessor(processorValue) === STRIPE_PROCESSOR_BACKUP) {
    void accountScopeId
    throw new Error(
      "The platform backup Stripe account is read-only; this studio must select a studio-owned payment account"
    )
  }
}

export function normalizeStripeProcessor(value: unknown): StripeProcessor {
  return value === STRIPE_PROCESSOR_BACKUP
    ? STRIPE_PROCESSOR_BACKUP
    : STRIPE_PROCESSOR_PRIMARY
}

export function getStripeRuntime(
  processorValue: unknown,
  accountScopeId: string | null | undefined
): StripeRuntime {
  const processor = normalizeStripeProcessor(processorValue)

  if (processor === STRIPE_PROCESSOR_BACKUP) {
    const backup = getBackupStripeConfiguration()
    if (!backup.runtimeReady) {
      throw new Error(`Backup Stripe is not configured: ${backup.runtimeErrors.join("; ")}`)
    }
    if (accountScopeId && accountScopeId !== backup.accountId) {
      throw new Error("Backup Stripe account does not match the account that owns this payment")
    }

    return {
      processor,
      stripe: getBackupStripe(),
      accountScopeId: backup.accountId,
      connectedAccountId: null,
      publishableKey: backup.publishableKey,
    }
  }

  return {
    processor,
    stripe: getStripe(),
    accountScopeId: accountScopeId || null,
    connectedAccountId: accountScopeId || null,
    publishableKey: String(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || ""),
  }
}

export function getStripeRuntimeForRoute(route: StripePaymentRoute) {
  return getStripeRuntime(route.processor, route.accountScopeId)
}

export function getStripeRequestOptions(
  runtime: Pick<StripeRuntime, "connectedAccountId">,
  options: Stripe.RequestOptions = {}
): Stripe.RequestOptions | undefined {
  if (runtime.connectedAccountId) {
    return { ...options, stripeAccount: runtime.connectedAccountId }
  }

  // stripe-node rejects an empty object in an optional request-options
  // position. Standalone backup calls have no Connect header, so omit the
  // argument entirely unless the caller supplied a real option such as an
  // idempotency key.
  return Object.keys(options).length > 0 ? options : undefined
}

export function getStripeMetadata(processor: StripeProcessor): Record<string, string> {
  if (processor === STRIPE_PROCESSOR_BACKUP) {
    return {
      currentStripeProcessor: "backup",
    }
  }

  return { currentStripeProcessor: "primary" }
}
