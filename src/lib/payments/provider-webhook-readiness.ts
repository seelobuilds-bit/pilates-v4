import type {
  PaymentProviderCapability,
  PaymentProviderName,
} from "./provider-types"

export const PAYMENT_WEBHOOK_SECRET_REQUIRED_PROVIDERS = [
  "STRIPE",
  "RYFT",
  "REVOLUT",
  "SQUARE",
  "CHECKOUT_COM",
  "ADYEN",
] as const satisfies readonly PaymentProviderName[]

const WEBHOOK_SECRET_REQUIRED_PROVIDER_SET = new Set<PaymentProviderName>(
  PAYMENT_WEBHOOK_SECRET_REQUIRED_PROVIDERS
)

export const PROVIDER_WEBHOOK_SECRET_ROTATION_OVERLAP_MS = 24 * 60 * 60 * 1_000

export type ProviderWebhookCredentialCandidate = Readonly<{
  credentialVersionId: string
  credentialRef: string
  version: number
  role: "CURRENT" | "PREVIOUS"
}>

type WebhookEndpointState = Readonly<{
  status: "PENDING" | "ACTIVE" | "ROTATING" | "DISABLED"
  signingSecretRef: string
  updatedAt: Date
}>

type WebhookCredentialState = Readonly<{
  id: string
  credentialRef: string
  version: number
  status: string
}>

type WebhookCapabilityState = Readonly<{
  capability: PaymentProviderCapability
  status: string
  verifiedAt: Date | null
}>

export function providerRequiresDedicatedWebhookSecret(
  provider: PaymentProviderName
) {
  return WEBHOOK_SECRET_REQUIRED_PROVIDER_SET.has(provider)
}

export function providerCredentialHasRequiredWebhookSecret(input: {
  provider: PaymentProviderName
  secrets: Readonly<Record<string, string>>
}) {
  if (input.provider === "PAYPAL") {
    return (
      typeof input.secrets.webhookId === "string" &&
      input.secrets.webhookId.trim().length > 0
    )
  }
  if (input.provider === "PAYPAL_BRAINTREE") {
    return (
      typeof input.secrets.publicKey === "string" &&
      input.secrets.publicKey.trim().length > 0 &&
      typeof input.secrets.privateKey === "string" &&
      input.secrets.privateKey.trim().length > 0
    )
  }
  if (!providerRequiresDedicatedWebhookSecret(input.provider)) return true
  return typeof input.secrets.webhookSecret === "string" &&
    input.secrets.webhookSecret.trim().length > 0
}

export function providerWebhookCapabilityFromAccountHealth(input: {
  provider: PaymentProviderName
  capability: PaymentProviderCapability
  providerReported: boolean
  accountCapabilityStatus: "AVAILABLE" | "PENDING" | "RESTRICTED"
  accountVerifiedAt: Date
}): Readonly<{ status: "AVAILABLE" | "PENDING" | "RESTRICTED" | "UNAVAILABLE"; verifiedAt: Date | null }> {
  if (!input.providerReported) {
    return Object.freeze({ status: "UNAVAILABLE" as const, verifiedAt: null })
  }
  if (
    input.capability === "WEBHOOKS" ||
    (input.provider === "ADYEN" &&
      (input.capability === "FULL_REFUNDS" || input.capability === "PARTIAL_REFUNDS"))
  ) {
    return Object.freeze({
      status:
        input.accountCapabilityStatus === "AVAILABLE"
          ? ("PENDING" as const)
          : input.accountCapabilityStatus,
      verifiedAt: null,
    })
  }
  return Object.freeze({
    status: input.accountCapabilityStatus,
    verifiedAt: input.accountVerifiedAt,
  })
}

export function preserveVerifiedProviderWebhookCapability<
  T extends WebhookCapabilityState,
>(input: {
  provider: PaymentProviderName
  capabilities: readonly T[]
  lastVerifiedAt: Date | null
}) {
  const { capabilities, lastVerifiedAt } = input
  if (!lastVerifiedAt) return capabilities
  return capabilities.map((capability) =>
    providerWebhookDependentCapabilities(input.provider).includes(
      capability.capability
    ) && capability.status === "PENDING"
      ? Object.freeze({
          ...capability,
          status: "AVAILABLE" as const,
          verifiedAt: lastVerifiedAt,
        })
      : capability
  )
}

export function providerWebhookDependentCapabilities(
  provider: PaymentProviderName
): readonly PaymentProviderCapability[] {
  return provider === "ADYEN"
    ? Object.freeze(["WEBHOOKS", "FULL_REFUNDS", "PARTIAL_REFUNDS"])
    : Object.freeze(["WEBHOOKS"])
}

export function selectProviderWebhookCredentialCandidates(input: {
  endpoint: WebhookEndpointState
  credentials: readonly WebhookCredentialState[]
  now?: Date
  overlapMs?: number
}): readonly ProviderWebhookCredentialCandidate[] {
  if (input.endpoint.status === "DISABLED") return Object.freeze([])
  const current = input.credentials.find(
    (credential) =>
      credential.status === "ACTIVE" &&
      credential.credentialRef === input.endpoint.signingSecretRef
  )
  if (!current) return Object.freeze([])

  const candidates: ProviderWebhookCredentialCandidate[] = [
    Object.freeze({
      credentialVersionId: current.id,
      credentialRef: current.credentialRef,
      version: current.version,
      role: "CURRENT" as const,
    }),
  ]
  if (input.endpoint.status !== "ROTATING") return Object.freeze(candidates)

  const now = input.now || new Date()
  const overlapMs = input.overlapMs ?? PROVIDER_WEBHOOK_SECRET_ROTATION_OVERLAP_MS
  const rotationAgeMs = now.getTime() - input.endpoint.updatedAt.getTime()
  if (rotationAgeMs < 0 || rotationAgeMs > overlapMs) {
    return Object.freeze(candidates)
  }

  const previous = input.credentials.find(
    (credential) =>
      credential.status === "HISTORICAL" &&
      credential.version === current.version - 1
  )
  if (previous) {
    candidates.push(
      Object.freeze({
        credentialVersionId: previous.id,
        credentialRef: previous.credentialRef,
        version: previous.version,
        role: "PREVIOUS" as const,
      })
    )
  }
  return Object.freeze(candidates)
}
