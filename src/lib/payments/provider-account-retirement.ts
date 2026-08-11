import type {
  PaymentProviderName,
} from "./provider-types"

export const PROVIDER_ACCOUNT_RETIREMENT_CONFIRMATION_PREFIX =
  "FINALIZE RETIREMENT" as const

export const PROVIDER_ACCOUNT_RETIREMENT_PHASES = [
  "CREDENTIALS_REVOKING",
  "COMPLETE",
] as const

export type ProviderAccountRetirementPhase =
  (typeof PROVIDER_ACCOUNT_RETIREMENT_PHASES)[number]

export type ProviderAccountRetirementDependencySnapshot = Readonly<{
  activeRoutes: number
  unsettledPayments: number
  openOperations: number
  activeBillingAgreements: number
  unresolvedBillingAttempts: number
  pendingRefunds: number
  unresolvedDisputes: number
  unresolvedDisputeEvents: number
  unresolvedWebhookEvents: number
  activeSavedMethods: number
  activeMandates: number
  activeWebhookEndpoints: number
}>

const RETIREMENT_DEPENDENCY_KEYS = [
  "activeRoutes",
  "unsettledPayments",
  "openOperations",
  "activeBillingAgreements",
  "unresolvedBillingAttempts",
  "pendingRefunds",
  "unresolvedDisputes",
  "unresolvedDisputeEvents",
  "unresolvedWebhookEvents",
  "activeSavedMethods",
  "activeMandates",
  "activeWebhookEndpoints",
] as const satisfies readonly (keyof ProviderAccountRetirementDependencySnapshot)[]

const AUTO_CLEANUP_KEYS = new Set<keyof ProviderAccountRetirementDependencySnapshot>([
  "activeWebhookEndpoints",
])

export function assessProviderAccountRetirement(
  snapshot: ProviderAccountRetirementDependencySnapshot
) {
  for (const key of RETIREMENT_DEPENDENCY_KEYS) {
    const value = snapshot[key]
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error("Provider account retirement dependency counts are invalid")
    }
  }
  const blockingReasons = RETIREMENT_DEPENDENCY_KEYS.filter(
    (key) => !AUTO_CLEANUP_KEYS.has(key) && snapshot[key] > 0
  )
  return Object.freeze({
    readyForLocalFinalization: blockingReasons.length === 0,
    blockingReasons: Object.freeze(blockingReasons),
    localWebhookEndpointsToDisable: snapshot.activeWebhookEndpoints,
    deletesFinancialHistory: false as const,
    deletesSavedMethodLineage: false as const,
  })
}

const PROVIDER_LABELS: Readonly<Record<PaymentProviderName, string>> = {
  STRIPE: "Stripe",
  RYFT: "Ryft",
  REVOLUT: "Revolut",
  MOLLIE: "Mollie",
  SQUARE: "Square",
  PAYPAL: "PayPal",
  PAYPAL_BRAINTREE: "PayPal Braintree",
  CHECKOUT_COM: "Checkout.com",
  ADYEN: "Adyen",
  WORLDPAY: "Worldpay",
  SUMUP: "SumUp",
}

export function providerAccountRetirementExternalRequirements(input: {
  provider: PaymentProviderName
  connectionType: "OAUTH" | "API_CREDENTIALS" | "LEGACY_CONNECT"
}) {
  const label = PROVIDER_LABELS[input.provider]
  const credentialRequirement =
    input.connectionType === "OAUTH"
      ? `Revoke CURRENT's OAuth grant in ${label}; do not revoke an unrelated application.`
      : `Revoke or rotate the ${label} credential supplied to CURRENT; do not disable a shared credential until every other legitimate user has moved.`
  return Object.freeze({
    verificationMode: "OWNER_ATTESTED_NOT_PROVIDER_VERIFIED" as const,
    providerVerified: false as const,
    requirements: Object.freeze([
      `Disable or delete CURRENT's webhook destination in the ${label} merchant dashboard and confirm deliveries have stopped.`,
      credentialRequirement,
      `Resolve every ${label}-managed subscription, delayed payment, refund, dispute, chargeback, and reconciliation item before continuing.`,
      "Keep the provider's audit receipt, case number, or change-log reference. Enter only that reference in CURRENT; never paste a secret or full card data.",
    ]),
  })
}

type RetirementAcknowledgements = Readonly<{
  webhookDisabledAtProvider: true
  credentialRevokedAtProvider: true
  externalLiabilitiesResolved: true
}>

export type ProviderAccountRetirementRequest = Readonly<{
  confirmation: string
  evidenceReference: string
  acknowledgements: RetirementAcknowledgements
}>

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[]
) {
  const keys = Object.keys(value)
  return keys.length === expected.length && keys.every((key) => expected.includes(key))
}

export function providerAccountRetirementConfirmation(accountId: string) {
  return `${PROVIDER_ACCOUNT_RETIREMENT_CONFIRMATION_PREFIX} ${accountId}`
}

export function parseProviderAccountRetirementRequest(
  value: unknown,
  accountId: string
): ProviderAccountRetirementRequest {
  if (
    !isPlainObject(value) ||
    !hasExactKeys(value, ["confirmation", "evidenceReference", "acknowledgements"])
  ) {
    throw new Error("Provider account retirement request is invalid")
  }
  if (value.confirmation !== providerAccountRetirementConfirmation(accountId)) {
    throw new Error("Provider account retirement confirmation does not match")
  }
  if (
    typeof value.evidenceReference !== "string" ||
    value.evidenceReference.trim().length < 4 ||
    value.evidenceReference.trim().length > 200 ||
    /\p{Cc}/u.test(value.evidenceReference)
  ) {
    throw new Error("Provider cleanup evidence reference is invalid")
  }
  if (
    !isPlainObject(value.acknowledgements) ||
    !hasExactKeys(value.acknowledgements, [
      "webhookDisabledAtProvider",
      "credentialRevokedAtProvider",
      "externalLiabilitiesResolved",
    ]) ||
    value.acknowledgements.webhookDisabledAtProvider !== true ||
    value.acknowledgements.credentialRevokedAtProvider !== true ||
    value.acknowledgements.externalLiabilitiesResolved !== true
  ) {
    throw new Error("Every provider cleanup acknowledgement is required")
  }
  return Object.freeze({
    confirmation: value.confirmation,
    evidenceReference: value.evidenceReference.trim(),
    acknowledgements: Object.freeze({
      webhookDisabledAtProvider: true as const,
      credentialRevokedAtProvider: true as const,
      externalLiabilitiesResolved: true as const,
    }),
  })
}

export type StoredProviderAccountRetirement = Readonly<{
  phase: ProviderAccountRetirementPhase
  attemptId: string
  completedAt: string | null
}>

export function storedProviderAccountRetirement(
  value: unknown
): StoredProviderAccountRetirement | null {
  if (!isPlainObject(value)) return null
  const retirement = value.providerRetirement
  if (!isPlainObject(retirement)) return null
  if (
    !PROVIDER_ACCOUNT_RETIREMENT_PHASES.includes(
      retirement.phase as ProviderAccountRetirementPhase
    ) ||
    typeof retirement.attemptId !== "string" ||
    !retirement.attemptId.trim()
  ) {
    return null
  }
  const completedAt =
    typeof retirement.completedAt === "string" && retirement.completedAt
      ? retirement.completedAt
      : null
  if (retirement.phase === "COMPLETE" && !completedAt) return null
  return Object.freeze({
    phase: retirement.phase as ProviderAccountRetirementPhase,
    attemptId: retirement.attemptId.trim(),
    completedAt,
  })
}

export function providerAccountRetirementBlocksExecution(value: unknown) {
  if (!isPlainObject(value)) return false
  // Any retirement marker, including a malformed/partially written one, is a
  // fail-closed boundary for provider calls. The owner flow can repair or
  // replace malformed metadata while the account remains disabled.
  return Object.prototype.hasOwnProperty.call(value, "providerRetirement")
}
