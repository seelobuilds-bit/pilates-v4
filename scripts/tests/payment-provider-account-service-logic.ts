import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../../src/lib/payments/provider-adapter"
import {
  InMemoryPaymentCredentialBackend,
  PaymentCredentialVaultError,
  PaymentProviderCredentialVault,
} from "../../src/lib/payments/credential-vault"
import {
  PaymentProviderAccountError,
  PaymentProviderAccountService,
  deriveProviderAccountStatus,
  parseCreateProviderAccountInput,
  parseRotateProviderAccountInput,
  preserveProviderAccountNewPaymentAcceptance,
  type InternalProviderAccount,
  type PaymentProviderAccountRepository,
  type PublicProviderAccount,
} from "../../src/lib/payments/provider-account-service"
import { PaymentProviderRegistry } from "../../src/lib/payments/provider-registry"

const repositorySource = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-account-repository.ts"),
  "utf8"
)
assert.equal(
  repositorySource.match(/expiresAt:\s*input\.credential\.expiresAt/g)?.length,
  2,
  "credential expiry must be persisted on both account creation and rotation"
)

const secretOne = "sk_test_service_secret_one"
const secretTwo = "sk_test_service_secret_two"
const webhookTwo = "whsec_service_secret_two"
const events: string[] = []
const ids = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
  "44444444-4444-4444-8444-444444444444",
]
const backend = new InMemoryPaymentCredentialBackend(() => {
  events.push("vault.store")
  const id = ids.shift()
  if (!id) throw new Error("test credential ids exhausted")
  return id
})
const vault = new PaymentProviderCredentialVault(backend)

function basePublicAccount(input: {
  id: string
  credentialRef: string
  publicConfig: Readonly<Record<string, unknown>> | null
  authScheme: string
  status?: PublicProviderAccount["status"]
  version?: number
}): PublicProviderAccount {
  const now = new Date("2026-08-04T10:00:00.000Z")
  return {
    id: input.id,
    provider: "STRIPE",
    environment: "SANDBOX",
    externalMerchantAccountId: "acct_studio_owned",
    label: "Main studio Stripe",
    ownership: "STUDIO_OWNED",
    connectionType: "API_CREDENTIALS",
    status: input.status || "ACTIVE",
    acceptsNewPayments: false,
    defaultCurrency: "eur",
    supportedCurrencies: ["eur"],
    lastValidatedAt: now,
    lastHealthAt: now,
    disabledAt: null,
    createdAt: now,
    updatedAt: now,
    credentialVersions: [
      {
        id: `credential-${input.version || 1}`,
        version: input.version || 1,
        authScheme: input.authScheme,
        publicConfig: input.publicConfig,
        status: "ACTIVE",
        validFrom: now,
        expiresAt: null,
        revokedAt: null,
        lastValidatedAt: now,
        createdAt: now,
      },
    ],
    capabilities: [
      { capability: "ACCOUNT_HEALTH", status: "AVAILABLE", verifiedAt: now },
      { capability: "PAYMENTS", status: "AVAILABLE", verifiedAt: now },
    ],
  }
}

class FakeRepository implements PaymentProviderAccountRepository {
  readonly publicAccounts: PublicProviderAccount[] = []
  readonly internalAccounts: InternalProviderAccount[] = []
  createCalls = 0
  rotateCalls = 0
  revalidateCalls = 0
  disableCalls = 0
  blockers = {
    activeRoutes: 0,
    inFlightOperations: 0,
    outcomeUnknownOperations: 0,
    activeBillingAgreements: 0,
    pendingRefunds: 0,
    openDisputes: 0,
    activeWebhookEndpoints: 0,
    activeSavedMethods: 0,
    activeMandates: 0,
  }

  async listPublic(studioId: string) {
    return studioId === "studio-1" ? this.publicAccounts : []
  }

  async findInternal(studioId: string, accountId: string) {
    return (
      this.internalAccounts.find(
        (account) => account.studioId === studioId && account.id === accountId
      ) || null
    )
  }

  async createValidated(input: Parameters<PaymentProviderAccountRepository["createValidated"]>[0]) {
    events.push("repository.create")
    this.createCalls += 1
    const persisted = JSON.stringify(input)
    assert.equal(persisted.includes(secretOne), false)
    assert.equal(persisted.includes("secrets"), false)
    assert.deepEqual(
      input.health.capabilities.find((capability) => capability.capability === "WEBHOOKS"),
      { capability: "WEBHOOKS", status: "PENDING", verifiedAt: null }
    )
    const account = basePublicAccount({
      id: "provider-account-1",
      credentialRef: input.credential.credentialRef,
      publicConfig: input.publicConfig,
      authScheme: input.credential.authScheme,
      status: input.health.status,
    })
    this.publicAccounts.push(account)
    this.internalAccounts.push({
      id: account.id,
      studioId: input.studioId,
      provider: input.provider,
      environment: input.environment,
      externalMerchantAccountId: input.externalMerchantAccountId,
      label: input.label,
      ownership: "STUDIO_OWNED",
      connectionType: input.connectionType,
      status: input.health.status,
      metadata: null,
      credentialVersions: [
        {
          id: "credential-1",
          version: 1,
          authScheme: input.credential.authScheme,
          credentialRef: input.credential.credentialRef,
          publicConfig: input.publicConfig,
          status: "ACTIVE",
        },
      ],
    })
    return account
  }

  async rotateValidated(input: Parameters<PaymentProviderAccountRepository["rotateValidated"]>[0]) {
    events.push("repository.rotate")
    this.rotateCalls += 1
    assert.deepEqual(
      input.health.capabilities.find((capability) => capability.capability === "WEBHOOKS"),
      { capability: "WEBHOOKS", status: "PENDING", verifiedAt: null }
    )
    const internalIndex = this.internalAccounts.findIndex(
      (account) => account.studioId === input.studioId && account.id === input.accountId
    )
    if (internalIndex < 0) throw new PaymentProviderAccountError("ACCOUNT_NOT_FOUND")
    const old = this.internalAccounts[internalIndex]
    const latestVersion = Math.max(...old.credentialVersions.map((credential) => credential.version))
    this.internalAccounts[internalIndex] = {
      ...old,
      status: input.health.status,
      credentialVersions: [
        ...old.credentialVersions.map((credential) => ({
          ...credential,
          status: "HISTORICAL" as const,
        })),
        {
          id: `credential-${latestVersion + 1}`,
          version: latestVersion + 1,
          authScheme: input.credential.authScheme,
          credentialRef: input.credential.credentialRef,
          publicConfig: input.publicConfig,
          status: "ACTIVE",
        },
      ],
    }
    const publicIndex = this.publicAccounts.findIndex((account) => account.id === input.accountId)
    const replacement = basePublicAccount({
      id: input.accountId,
      credentialRef: input.credential.credentialRef,
      publicConfig: input.publicConfig,
      authScheme: input.credential.authScheme,
      status: input.health.status,
      version: latestVersion + 1,
    })
    this.publicAccounts[publicIndex] = replacement
    return replacement
  }

  async updateHealth(input: Parameters<PaymentProviderAccountRepository["updateHealth"]>[0]) {
    this.revalidateCalls += 1
    const account = this.publicAccounts.find((candidate) => candidate.id === input.accountId)
    if (!account) throw new PaymentProviderAccountError("ACCOUNT_NOT_FOUND")
    return account
  }

  async disable(studioId: string, accountId: string) {
    this.disableCalls += 1
    const index = this.publicAccounts.findIndex((account) => account.id === accountId)
    const internalIndex = this.internalAccounts.findIndex(
      (account) => account.id === accountId && account.studioId === studioId
    )
    if (index < 0 || internalIndex < 0) return null
    const account = { ...this.publicAccounts[index], status: "DISABLED" as const }
    this.publicAccounts[index] = account
    this.internalAccounts[internalIndex] = {
      ...this.internalAccounts[internalIndex],
      status: "DISABLED",
    }
    return account
  }

  async deactivationBlockers() {
    return this.blockers
  }
}

let providerMerchantId = "acct_studio_owned"
const adapter: PaymentProviderAdapter = {
  provider: "STRIPE",
  capabilities: new Set(["ACCOUNT_CONNECTION", "ACCOUNT_HEALTH", "PAYMENTS", "WEBHOOKS"]),
  async inspectAccount(context): Promise<ProviderAccountHealth> {
    events.push("adapter.inspect")
    assert.ok(context.credentials.secretKey === secretOne || context.credentials.secretKey === secretTwo)
    if (context.credentials.secretKey === secretOne) {
      assert.equal(context.credentials.webhookSecret, undefined)
    } else {
      assert.equal(context.credentials.webhookSecret, webhookTwo)
    }
    assert.equal(context.account.ownership, "STUDIO_OWNED")
    return {
      valid: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      merchantId: providerMerchantId,
      businessName: "Studio One",
      country: "IE",
      defaultCurrency: "eur",
      problems: [],
      capabilities: ["ACCOUNT_CONNECTION", "ACCOUNT_HEALTH", "PAYMENTS", "WEBHOOKS"],
    }
  },
  async chargeSavedPaymentMethod() {
    throw new Error("not called")
  },
  async verifyAndNormalizeWebhook() {
    return []
  },
}

const repository = new FakeRepository()
const registry = new PaymentProviderRegistry().register(adapter)
const service = new PaymentProviderAccountService(repository, vault, registry)

const createPayload = {
  provider: "stripe",
  environment: "sandbox",
  externalMerchantAccountId: "acct_studio_owned",
  label: "Main studio Stripe",
  defaultCurrency: "EUR",
  credential: {
    authScheme: "api_key",
    secrets: { secretKey: secretOne },
  },
  publicConfig: { publishableKey: "pk_test_studio_owned" },
}

async function main() {
  const healthyAccount: ProviderAccountHealth = {
    valid: true,
    chargesEnabled: true,
    payoutsEnabled: true,
    merchantId: "merchant_1",
    businessName: null,
    country: null,
    defaultCurrency: "eur",
    problems: [],
    capabilities: ["PAYMENTS"],
  }
  assert.equal(deriveProviderAccountStatus(healthyAccount), "ACTIVE")
  assert.equal(
    deriveProviderAccountStatus({ ...healthyAccount, payoutsEnabled: null }),
    "ACTIVE",
    "providers that cannot read payout state can still accept payments when credentials and charges are verified"
  )
  assert.equal(
    deriveProviderAccountStatus({ ...healthyAccount, payoutsEnabled: false }),
    "RESTRICTED"
  )
  assert.equal(
    preserveProviderAccountNewPaymentAcceptance({
      currentlyAcceptsNewPayments: true,
      nextStatus: "ACTIVE",
    }),
    true
  )
  assert.equal(
    preserveProviderAccountNewPaymentAcceptance({
      currentlyAcceptsNewPayments: true,
      nextStatus: "RESTRICTED",
    }),
    false
  )

  for (const [provider, authScheme, secrets] of [
    ["STRIPE", "API_KEY", { secretKey: "stripe_secret" }],
    ["RYFT", "API_KEY", { apiKey: "ryft_secret" }],
    ["REVOLUT", "API_KEY", { apiKey: "revolut_secret" }],
    ["SQUARE", "OAUTH2", { accessToken: "square_token" }],
    ["CHECKOUT_COM", "API_KEY", { secretKey: "checkout_secret" }],
    ["ADYEN", "API_KEY", { apiKey: "adyen_secret" }],
  ] as const) {
    assert.doesNotThrow(() =>
      parseCreateProviderAccountInput({
        provider,
        environment: "SANDBOX",
        externalMerchantAccountId: `${provider.toLowerCase()}_merchant`,
        label: `${provider} test`,
        credential: { authScheme, secrets },
      })
    )
    assert.throws(
      () =>
        parseRotateProviderAccountInput(
          { credential: { authScheme, secrets } },
          { provider, environment: "SANDBOX" }
        ),
      (error: unknown) =>
        error instanceof PaymentProviderAccountError && error.code === "INVALID_INPUT"
    )
  }
  assert.doesNotThrow(() =>
    parseCreateProviderAccountInput({
      provider: "MOLLIE",
      environment: "SANDBOX",
      externalMerchantAccountId: "mollie_merchant",
      label: "Mollie test",
      credential: { authScheme: "API_KEY", secrets: { apiKey: "mollie_secret" } },
    })
  )
  for (const parse of [
    () =>
      parseCreateProviderAccountInput({
        provider: "PAYPAL_BRAINTREE",
        environment: "SANDBOX",
        externalMerchantAccountId: "merchant_eur",
        label: "Braintree test",
        credential: {
          authScheme: "OAUTH2",
          secrets: { accessToken: "unsupported_braintree_oauth" },
        },
      }),
    () =>
      parseRotateProviderAccountInput(
        {
          credential: {
            authScheme: "OAUTH2",
            secrets: { accessToken: "unsupported_braintree_oauth" },
          },
        },
        { provider: "PAYPAL_BRAINTREE", environment: "SANDBOX" }
      ),
  ]) {
    assert.throws(
      parse,
      (error: unknown) =>
        error instanceof PaymentProviderAccountError && error.code === "INVALID_INPUT"
    )
  }
  assert.doesNotThrow(() =>
    parseCreateProviderAccountInput({
      provider: "PAYPAL_BRAINTREE",
      environment: "SANDBOX",
      externalMerchantAccountId: "merchant_eur",
      label: "Braintree key pair",
      credential: {
        authScheme: "KEY_PAIR",
        secrets: { publicKey: "bt_public", privateKey: "bt_private" },
      },
    })
  )
  assert.equal(
    preserveProviderAccountNewPaymentAcceptance({
      currentlyAcceptsNewPayments: false,
      nextStatus: "ACTIVE",
    }),
    false
  )

  const adyenLive = parseCreateProviderAccountInput({
    provider: "ADYEN",
    environment: "LIVE",
    externalMerchantAccountId: "CurrentStudioECOM",
    label: "Adyen live",
    credential: {
      authScheme: "API_KEY",
      secrets: { apiKey: "adyen-api-key", webhookSecret: "0123456789abcdef" },
    },
    publicConfig: { liveEndpointPrefix: "current-studio" },
  })
  assert.deepEqual(adyenLive.publicConfig, {
    liveEndpointPrefix: "current-studio",
  })
  for (const publicConfig of [
    undefined,
    { liveEndpointPrefix: "-bad" },
    { liveEndpointPrefix: "bad.adyenpayments.com" },
    { liveEndpointPrefix: "bad/path" },
  ]) {
    assert.throws(
      () =>
        parseCreateProviderAccountInput({
          provider: "ADYEN",
          environment: "LIVE",
          externalMerchantAccountId: "CurrentStudioECOM",
          label: "Adyen live",
          credential: {
            authScheme: "API_KEY",
            secrets: {
              apiKey: "adyen-api-key",
              webhookSecret: "0123456789abcdef",
            },
          },
          publicConfig,
        }),
      (error: unknown) =>
        error instanceof PaymentProviderAccountError && error.code === "INVALID_INPUT"
    )
  }
  assert.throws(
    () =>
      parseCreateProviderAccountInput({
        provider: "ADYEN",
        environment: "SANDBOX",
        externalMerchantAccountId: "CurrentStudioECOM",
        label: "Adyen test",
        credential: {
          authScheme: "API_KEY",
          secrets: {
            apiKey: "adyen-api-key",
            webhookSecret: "0123456789abcdef",
          },
        },
        publicConfig: { liveEndpointPrefix: "must-not-be-used-in-test" },
      }),
    (error: unknown) =>
      error instanceof PaymentProviderAccountError && error.code === "INVALID_INPUT"
  )

  const initialCatalog = await service.catalog("studio-1")
  assert.equal(initialCatalog.length, 10)
  assert.equal(initialCatalog.every((provider) => provider.configured === false), true)
  assert.equal(initialCatalog.every((provider) => provider.certified === false), true)
  assert.equal(
    initialCatalog.every(
      (provider) =>
        provider.readiness.provider === provider.provider &&
        provider.readiness.totalFlowCount > 0
    ),
    true,
    "the catalog API must expose a code-derived readiness matrix for every processor"
  )
  assert.equal(
    initialCatalog.find((provider) => provider.provider === "STRIPE")?.accountVerificationAvailable,
    true
  )
  assert.equal(
    initialCatalog.find((provider) => provider.provider === "RYFT")?.accountVerificationAvailable,
    false
  )

  const liveBlockedService = new PaymentProviderAccountService(
    repository,
    vault,
    registry,
    () => false
  )
  await assert.rejects(
    () => liveBlockedService.create("studio-1", "owner-1", {
      ...createPayload,
      environment: "live",
      label: "Main studio Stripe live",
      credential: {
        authScheme: "api_key",
        secrets: {
          secretKey: "sk_live_service_secret",
        },
      },
      publicConfig: { publishableKey: "pk_live_studio_owned" },
    }),
    (error: unknown) =>
      error instanceof PaymentProviderAccountError &&
      error.code === "PROVIDER_NOT_AVAILABLE"
  )
  assert.deepEqual(events, [])

  const account = await service.create("studio-1", "owner-1", createPayload)
  assert.deepEqual(events.slice(0, 3), ["vault.store", "adapter.inspect", "repository.create"])
  assert.equal(account.ownership, "STUDIO_OWNED")
  assert.equal(account.acceptsNewPayments, false)
  const publicJson = JSON.stringify(account)
  assert.equal(publicJson.includes(secretOne), false)
  assert.equal(publicJson.includes("credentialRef"), false)
  assert.equal(repository.createCalls, 1)
  const internal = repository.internalAccounts[0]
  const originalRef = internal.credentialVersions[0].credentialRef
  assert.equal((await vault.read(originalRef)).secrets.secretKey, secretOne)

  const configuredCatalog = await service.catalog("studio-1")
  assert.equal(
    configuredCatalog.find((provider) => provider.provider === "STRIPE")?.configured,
    true
  )
  assert.equal(
    configuredCatalog.find((provider) => provider.provider === "STRIPE")?.certified,
    false
  )

  await assert.rejects(
    () =>
      service.create("studio-1", "owner-1", {
        ...createPayload,
        provider: "RYFT",
        externalMerchantAccountId: "merchant_ryft",
        credential: {
          authScheme: "API_KEY",
          secrets: { apiKey: "private_ryft", webhookSecret: "ryft_webhook" },
        },
        publicConfig: undefined,
      }),
    (error: unknown) =>
      error instanceof PaymentProviderAccountError && error.code === "PROVIDER_NOT_AVAILABLE"
  )

  providerMerchantId = "acct_different_owner"
  await assert.rejects(
    () => service.create("studio-1", "owner-1", createPayload),
    (error: unknown) =>
      error instanceof PaymentProviderAccountError && error.code === "ACCOUNT_VALIDATION_FAILED"
  )
  assert.equal(repository.createCalls, 1)
  await assert.rejects(
    () => vault.read("pcv1:memory:22222222-2222-4222-8222-222222222222"),
    (error: unknown) =>
      error instanceof PaymentCredentialVaultError &&
      error.code === "PAYMENT_CREDENTIAL_NOT_FOUND"
  )

  providerMerchantId = "acct_studio_owned"
  const rotated = await service.rotate("studio-1", "owner-1", account.id, {
    credential: {
      authScheme: "API_KEY",
      secrets: { secretKey: secretTwo, webhookSecret: webhookTwo },
    },
  })
  assert.equal(rotated.credentialVersions[0].version, 2)
  assert.deepEqual(rotated.credentialVersions[0].publicConfig, {
    publishableKey: "pk_test_studio_owned",
  })
  assert.equal(repository.rotateCalls, 1)
  const rotatedInternal = repository.internalAccounts[0]
  const historical = rotatedInternal.credentialVersions.find(
    (credential) => credential.status === "HISTORICAL"
  )
  const active = rotatedInternal.credentialVersions.find(
    (credential) => credential.status === "ACTIVE"
  )
  assert.ok(historical)
  assert.ok(active)
  assert.equal((await vault.read(historical.credentialRef)).secrets.secretKey, secretOne)
  assert.equal((await vault.read(active.credentialRef)).secrets.secretKey, secretTwo)

  await service.revalidate("studio-1", account.id)
  assert.equal(repository.revalidateCalls, 1)

  repository.blockers.activeMandates = 1
  await assert.rejects(
    () => service.disable("studio-1", account.id),
    (error: unknown) =>
      error instanceof PaymentProviderAccountError &&
      error.code === "ACCOUNT_DEPENDENCIES_ACTIVE"
  )
  assert.equal(repository.disableCalls, 0)
  assert.notEqual(repository.publicAccounts[0].status, "DISABLED")
  repository.blockers.activeMandates = 0

  const disabled = await service.disable("studio-1", account.id)
  assert.equal(disabled.status, "DISABLED")
  assert.equal(repository.disableCalls, 1)

  repository.blockers.activeRoutes = 1
  await assert.rejects(
    () => service.disable("studio-1", account.id),
    (error: unknown) =>
      error instanceof PaymentProviderAccountError &&
      error.code === "ACCOUNT_DEPENDENCIES_ACTIVE"
  )
  assert.equal(
    repository.disableCalls,
    1,
    "a legacy partial DISABLED state must not bypass dependency cleanup"
  )
  repository.internalAccounts[0] = {
    ...repository.internalAccounts[0],
    metadata: { providerTransition: { mode: "PLANNED_SWITCH" } },
  }
  const disabledReplay = await service.disable("studio-1", account.id)
  assert.equal(disabledReplay.status, "DISABLED")
  assert.equal(
    repository.disableCalls,
    2,
    "a committed safe transition must make disable idempotent"
  )
  await assert.rejects(
    () => service.rotate("studio-1", "owner-1", account.id, {
      credential: { authScheme: "API_KEY", secrets: { secretKey: secretTwo } },
    }),
    (error: unknown) =>
      error instanceof PaymentProviderAccountError && error.code === "ACCOUNT_STATE_CONFLICT"
  )

  // Permanent retirement is intentionally not exposed through this general
  // account service. The dedicated owner retirement flow performs two locked
  // dependency checks, disables webhook ingress, and destroys every local
  // credential before it can write REVOKED.
  assert.equal((await vault.read(active.credentialRef)).secrets.secretKey, secretTwo)
  repository.blockers.activeRoutes = 0
  assert.equal((await vault.read(historical.credentialRef)).secrets.secretKey, secretOne)

  console.log("Payment provider account service logic passed")
}

void main()
