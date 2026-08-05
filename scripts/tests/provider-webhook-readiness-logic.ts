import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  PAYMENT_WEBHOOK_SECRET_REQUIRED_PROVIDERS,
  PROVIDER_WEBHOOK_SECRET_ROTATION_OVERLAP_MS,
  preserveVerifiedProviderWebhookCapability,
  providerCredentialHasRequiredWebhookSecret,
  providerWebhookCapabilityFromAccountHealth,
  providerWebhookDependentCapabilities,
  selectProviderWebhookCredentialCandidates,
} from "../../src/lib/payments/provider-webhook-readiness"

assert.deepEqual(PAYMENT_WEBHOOK_SECRET_REQUIRED_PROVIDERS, [
  "STRIPE",
  "RYFT",
  "REVOLUT",
  "SQUARE",
  "CHECKOUT_COM",
  "ADYEN",
])
for (const provider of PAYMENT_WEBHOOK_SECRET_REQUIRED_PROVIDERS) {
  assert.equal(
    providerCredentialHasRequiredWebhookSecret({ provider, secrets: {} }),
    false
  )
  assert.equal(
    providerCredentialHasRequiredWebhookSecret({
      provider,
      secrets: { webhookSecret: "signed-secret" },
    }),
    true
  )
}
assert.equal(
  providerCredentialHasRequiredWebhookSecret({
    provider: "MOLLIE",
    secrets: { apiKey: "mollie-key" },
  }),
  true
)
assert.equal(
  providerCredentialHasRequiredWebhookSecret({
    provider: "PAYPAL_BRAINTREE",
    secrets: { accessToken: "oauth_does_not_verify_braintree_webhooks" },
  }),
  false
)
assert.equal(
  providerCredentialHasRequiredWebhookSecret({
    provider: "PAYPAL_BRAINTREE",
    secrets: { publicKey: "bt_public", privateKey: "bt_private" },
  }),
  true
)

const healthCheckedAt = new Date("2026-08-04T10:00:00.000Z")
assert.deepEqual(
  providerWebhookCapabilityFromAccountHealth({
    provider: "STRIPE",
    capability: "WEBHOOKS",
    providerReported: true,
    accountCapabilityStatus: "AVAILABLE",
    accountVerifiedAt: healthCheckedAt,
  }),
  { status: "PENDING", verifiedAt: null }
)
for (const capability of ["FULL_REFUNDS", "PARTIAL_REFUNDS"] as const) {
  assert.deepEqual(
    providerWebhookCapabilityFromAccountHealth({
      provider: "ADYEN",
      capability,
      providerReported: true,
      accountCapabilityStatus: "AVAILABLE",
      accountVerifiedAt: healthCheckedAt,
    }),
    { status: "PENDING", verifiedAt: null },
    `Adyen ${capability} must wait for its canonical webhook path`
  )
}
assert.deepEqual(
  providerWebhookCapabilityFromAccountHealth({
    provider: "STRIPE",
    capability: "FULL_REFUNDS",
    providerReported: true,
    accountCapabilityStatus: "AVAILABLE",
    accountVerifiedAt: healthCheckedAt,
  }),
  { status: "AVAILABLE", verifiedAt: healthCheckedAt }
)
assert.deepEqual(providerWebhookDependentCapabilities("ADYEN"), [
  "WEBHOOKS",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
])

const firstDeliveryAt = new Date("2026-08-04T11:00:00.000Z")
const adyenCapabilities = preserveVerifiedProviderWebhookCapability({
  provider: "ADYEN",
  capabilities: [
    { capability: "WEBHOOKS" as const, status: "PENDING", verifiedAt: null },
    { capability: "FULL_REFUNDS" as const, status: "PENDING", verifiedAt: null },
    { capability: "PARTIAL_REFUNDS" as const, status: "PENDING", verifiedAt: null },
    { capability: "PAYMENTS" as const, status: "AVAILABLE", verifiedAt: healthCheckedAt },
  ],
  lastVerifiedAt: firstDeliveryAt,
})
assert.equal(
  adyenCapabilities
    .filter((capability) => providerWebhookDependentCapabilities("ADYEN").includes(capability.capability))
    .every(
      (capability) =>
        capability.status === "AVAILABLE" && capability.verifiedAt === firstDeliveryAt
    ),
  true
)
assert.equal(adyenCapabilities.find((capability) => capability.capability === "PAYMENTS")?.verifiedAt, healthCheckedAt)
assert.deepEqual(
  preserveVerifiedProviderWebhookCapability({
    provider: "STRIPE",
    capabilities: [
      { capability: "WEBHOOKS" as const, status: "RESTRICTED", verifiedAt: null },
    ],
    lastVerifiedAt: firstDeliveryAt,
  }),
  [{ capability: "WEBHOOKS", status: "RESTRICTED", verifiedAt: null }],
  "endpoint readiness must not hide a provider account restriction"
)

const rotatedAt = new Date("2026-08-04T12:00:00.000Z")
const credentials = [
  { id: "credential-2", credentialRef: "new-ref", version: 2, status: "ACTIVE" },
  { id: "credential-1", credentialRef: "old-ref", version: 1, status: "HISTORICAL" },
  { id: "credential-0", credentialRef: "ancient-ref", version: 0, status: "HISTORICAL" },
]
assert.deepEqual(
  selectProviderWebhookCredentialCandidates({
    endpoint: {
      status: "PENDING",
      signingSecretRef: "new-ref",
      updatedAt: rotatedAt,
    },
    credentials,
    now: rotatedAt,
  }).map((candidate) => candidate.role),
  ["CURRENT"]
)
assert.deepEqual(
  selectProviderWebhookCredentialCandidates({
    endpoint: {
      status: "ROTATING",
      signingSecretRef: "new-ref",
      updatedAt: rotatedAt,
    },
    credentials,
    now: new Date(rotatedAt.getTime() + PROVIDER_WEBHOOK_SECRET_ROTATION_OVERLAP_MS),
  }).map((candidate) => [candidate.role, candidate.credentialRef]),
  [["CURRENT", "new-ref"], ["PREVIOUS", "old-ref"]]
)
assert.deepEqual(
  selectProviderWebhookCredentialCandidates({
    endpoint: {
      status: "ROTATING",
      signingSecretRef: "new-ref",
      updatedAt: rotatedAt,
    },
    credentials,
    now: new Date(rotatedAt.getTime() + PROVIDER_WEBHOOK_SECRET_ROTATION_OVERLAP_MS + 1),
  }).map((candidate) => candidate.role),
  ["CURRENT"],
  "the previous secret must fail closed after the overlap window"
)
assert.deepEqual(
  selectProviderWebhookCredentialCandidates({
    endpoint: {
      status: "ROTATING",
      signingSecretRef: "missing-ref",
      updatedAt: rotatedAt,
    },
    credentials,
    now: rotatedAt,
  }),
  [],
  "a stale endpoint reference must not fall back to an arbitrary historical secret"
)

const repositorySource = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-account-repository.ts"),
  "utf8"
)
assert.match(
  repositorySource,
  /providerWebhookEndpoint\.create\([\s\S]*status: "PENDING"[\s\S]*lastVerifiedAt: null/
)
assert.match(
  repositorySource,
  /providerWebhookEndpoint\.updateMany\([\s\S]*status: "ROTATING"[\s\S]*lastVerifiedAt: null/
)
assert.match(repositorySource, /preserveVerifiedProviderWebhookCapability/)

console.log("provider webhook readiness logic passed")
