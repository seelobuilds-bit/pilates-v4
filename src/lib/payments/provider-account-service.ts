import {
  paymentProviderAdapterCapabilityIsExecutable,
  type ProviderAccountHealth,
  type PaymentProviderAdapter,
} from "./provider-adapter"
import {
  PAYMENT_PROVIDER_CATALOG,
  PaymentProviderRegistry,
  getProviderCatalogEntry,
  paymentProviderCatalogAcceptsAuthScheme,
} from "./provider-registry"
import {
  PAYMENT_PROVIDER_CAPABILITIES,
  parseSupportedPaymentProvider,
  type PaymentProviderCapability,
  type PaymentProviderEnvironment,
  type PaymentProviderName,
  type ProviderExecutionContext,
} from "./provider-types"
import {
  PAYMENT_CREDENTIAL_AUTH_SCHEMES,
  PaymentCredentialVaultError,
  paymentProviderCredentialAuthSchemeIsSupported,
  validatePaymentProviderCredentialPayload,
  type PaymentCredentialAuthScheme,
  type PaymentProviderCredentialPayload,
  type PaymentProviderCredentialVault,
  type StoredPaymentCredential,
} from "./credential-vault"
import {
  assessProviderAccountDeactivation,
  type AccountDeactivationBlockers,
} from "./provider-switch-safety"
import { isLivePaymentProviderEnabled } from "./provider-live-gating"
import { buildPaymentProviderReadiness } from "./provider-readiness"
import { storedProviderAccountTransitionMode } from "./provider-switch-operation"
import {
  providerCredentialHasRequiredWebhookSecret,
  providerWebhookCapabilityFromAccountHealth,
} from "./provider-webhook-readiness"

export type ProviderAccountStatus =
  | "DRAFT"
  | "VERIFYING"
  | "ACTION_REQUIRED"
  | "ACTIVE"
  | "RESTRICTED"
  | "REVOKED"
  | "DISABLED"

export type ProviderCredentialStatus =
  | "ACTIVE"
  | "ROTATING"
  | "REVOKED"
  | "EXPIRED"
  | "HISTORICAL"

export type ProviderConnectionType = "OAUTH" | "API_CREDENTIALS" | "LEGACY_CONNECT"
export type ProviderCapabilityStatus = "AVAILABLE" | "PENDING" | "RESTRICTED" | "UNAVAILABLE"

export type PublicCredentialVersion = Readonly<{
  id: string
  version: number
  authScheme: string
  publicConfig: Readonly<Record<string, unknown>> | null
  status: ProviderCredentialStatus
  validFrom: Date
  expiresAt: Date | null
  revokedAt: Date | null
  lastValidatedAt: Date | null
  createdAt: Date
}>

export type PublicProviderCapability = Readonly<{
  capability: PaymentProviderCapability
  status: ProviderCapabilityStatus
  verifiedAt: Date | null
}>

export type PublicProviderAccount = Readonly<{
  id: string
  provider: PaymentProviderName
  environment: PaymentProviderEnvironment
  externalMerchantAccountId: string
  label: string
  ownership: "STUDIO_OWNED" | "LEGACY_PLATFORM_MANAGED"
  connectionType: ProviderConnectionType
  status: ProviderAccountStatus
  acceptsNewPayments: boolean
  defaultCurrency: string | null
  supportedCurrencies: readonly string[]
  lastValidatedAt: Date | null
  lastHealthAt: Date | null
  disabledAt: Date | null
  createdAt: Date
  updatedAt: Date
  credentialVersions: readonly PublicCredentialVersion[]
  capabilities: readonly PublicProviderCapability[]
}>

export type InternalProviderCredential = Readonly<{
  id: string
  version: number
  authScheme: string
  credentialRef: string
  publicConfig: Readonly<Record<string, unknown>> | null
  status: ProviderCredentialStatus
}>

export type InternalProviderAccount = Readonly<{
  id: string
  studioId: string
  provider: PaymentProviderName
  environment: PaymentProviderEnvironment
  externalMerchantAccountId: string
  label: string
  ownership: "STUDIO_OWNED" | "LEGACY_PLATFORM_MANAGED"
  connectionType: ProviderConnectionType
  status: ProviderAccountStatus
  metadata: Readonly<Record<string, unknown>> | null
  credentialVersions: readonly InternalProviderCredential[]
}>

export type ProviderCapabilityWrite = Readonly<{
  capability: PaymentProviderCapability
  status: ProviderCapabilityStatus
  verifiedAt: Date | null
}>

export type ProviderHealthWrite = Readonly<{
  status: ProviderAccountStatus
  defaultCurrency: string | null
  supportedCurrencies: readonly string[]
  rawCapabilities: readonly PaymentProviderCapability[]
  lastValidatedAt: Date
  lastHealthAt: Date
  capabilities: readonly ProviderCapabilityWrite[]
}>

export interface PaymentProviderAccountRepository {
  listPublic(studioId: string): Promise<readonly PublicProviderAccount[]>
  findInternal(studioId: string, accountId: string): Promise<InternalProviderAccount | null>
  createValidated(input: {
    studioId: string
    userId: string
    provider: PaymentProviderName
    environment: PaymentProviderEnvironment
    externalMerchantAccountId: string
    label: string
    connectionType: Exclude<ProviderConnectionType, "LEGACY_CONNECT">
    credential: StoredPaymentCredential
    publicConfig: Readonly<Record<string, unknown>> | null
    requestedDefaultCurrency: string | null
    health: ProviderHealthWrite
  }): Promise<PublicProviderAccount>
  rotateValidated(input: {
    studioId: string
    userId: string
    accountId: string
    credential: StoredPaymentCredential
    publicConfig: Readonly<Record<string, unknown>> | null
    health: ProviderHealthWrite
  }): Promise<PublicProviderAccount>
  updateHealth(input: {
    studioId: string
    accountId: string
    credentialVersionId: string
    health: ProviderHealthWrite
  }): Promise<PublicProviderAccount>
  disable(studioId: string, accountId: string): Promise<PublicProviderAccount | null>
  deactivationBlockers(
    studioId: string,
    accountId: string
  ): Promise<AccountDeactivationBlockers>
}

export interface ProviderCredentialVaultPort {
  store(value: unknown): ReturnType<PaymentProviderCredentialVault["store"]>
  read(
    credentialRef: unknown,
    expected?: Parameters<PaymentProviderCredentialVault["read"]>[1]
  ): ReturnType<PaymentProviderCredentialVault["read"]>
  rotate(input: Parameters<PaymentProviderCredentialVault["rotate"]>[0]): ReturnType<PaymentProviderCredentialVault["rotate"]>
  refreshOAuthCredentials(
    input: Parameters<PaymentProviderCredentialVault["refreshOAuthCredentials"]>[0]
  ): ReturnType<PaymentProviderCredentialVault["refreshOAuthCredentials"]>
  revoke(credentialRef: unknown): ReturnType<PaymentProviderCredentialVault["revoke"]>
}

export type CreateProviderAccountInput = Readonly<{
  provider: unknown
  environment: unknown
  externalMerchantAccountId: unknown
  label: unknown
  defaultCurrency?: unknown
  credential: unknown
  publicConfig?: unknown
}>

export type RotateProviderAccountInput = Readonly<{
  credential: unknown
  publicConfig?: unknown
}>

export type PaymentProviderAccountErrorCode =
  | "INVALID_INPUT"
  | "PROVIDER_NOT_AVAILABLE"
  | "ACCOUNT_VALIDATION_FAILED"
  | "ACCOUNT_NOT_FOUND"
  | "ACCOUNT_CONFLICT"
  | "ACCOUNT_STATE_CONFLICT"
  | "ACCOUNT_DEPENDENCIES_ACTIVE"
  | "ACCOUNT_PERSISTENCE_FAILED"

const SAFE_MESSAGES: Record<PaymentProviderAccountErrorCode, string> = {
  INVALID_INPUT: "The payment provider account details are invalid.",
  PROVIDER_NOT_AVAILABLE: "That payment provider is not available for account verification yet.",
  ACCOUNT_VALIDATION_FAILED: "The provider could not verify this studio-owned merchant account.",
  ACCOUNT_NOT_FOUND: "Payment provider account not found.",
  ACCOUNT_CONFLICT: "That merchant account is already connected.",
  ACCOUNT_STATE_CONFLICT: "The payment provider account cannot perform that action in its current state.",
  ACCOUNT_DEPENDENCIES_ACTIVE:
    "This account still owns routes, payments, refunds, subscriptions, or webhooks and its credentials must be retained.",
  ACCOUNT_PERSISTENCE_FAILED: "The verified payment provider account could not be saved.",
}

export class PaymentProviderAccountError extends Error {
  constructor(readonly code: PaymentProviderAccountErrorCode) {
    super(SAFE_MESSAGES[code])
    this.name = "PaymentProviderAccountError"
  }
}

function invalidInput(): never {
  throw new PaymentProviderAccountError("INVALID_INPUT")
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[], required: readonly string[]) {
  const keys = Object.keys(value)
  if (keys.some((key) => !allowed.includes(key)) || required.some((key) => !keys.includes(key))) {
    invalidInput()
  }
}

function cleanString(value: unknown, maximum: number) {
  if (typeof value !== "string") invalidInput()
  const normalized = value.trim()
  if (!normalized || normalized.length > maximum || /\p{Cc}/u.test(normalized)) invalidInput()
  return normalized
}

function cleanEnvironment(value: unknown): PaymentProviderEnvironment {
  const normalized = typeof value === "string" ? value.trim().toUpperCase() : ""
  if (normalized !== "SANDBOX" && normalized !== "LIVE") invalidInput()
  return normalized
}

function cleanCurrency(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null
  if (typeof value !== "string" || !/^[A-Za-z]{3}$/.test(value.trim())) invalidInput()
  return value.trim().toLowerCase()
}

function cleanCredentialInput(
  value: unknown,
  provider: PaymentProviderName,
  environment: PaymentProviderEnvironment,
  options: { requireWebhookSecret: boolean }
): PaymentProviderCredentialPayload {
  if (!isPlainObject(value)) invalidInput()
  exactKeys(value, ["authScheme", "secrets"], ["authScheme", "secrets"])
  const authScheme = typeof value.authScheme === "string" ? value.authScheme.trim().toUpperCase() : ""
  if (!PAYMENT_CREDENTIAL_AUTH_SCHEMES.includes(authScheme as PaymentCredentialAuthScheme)) {
    invalidInput()
  }
  try {
    const payload = validatePaymentProviderCredentialPayload({
      schemaVersion: 1,
      provider,
      environment,
      authScheme,
      secrets: value.secrets,
    })
    if (
      options.requireWebhookSecret &&
      !providerCredentialHasRequiredWebhookSecret(payload)
    ) {
      invalidInput()
    }
    return payload
  } catch (error) {
    if (error instanceof PaymentCredentialVaultError) invalidInput()
    throw error
  }
}

const PUBLIC_CONFIG_KEYS: Readonly<Record<PaymentProviderName, readonly string[]>> = {
  STRIPE: ["publishableKey"],
  RYFT: ["publicKey"],
  REVOLUT: ["publicToken"],
  MOLLIE: [],
  SQUARE: ["applicationId", "merchantCountry"],
  PAYPAL: [],
  PAYPAL_BRAINTREE: [],
  CHECKOUT_COM: ["merchantCountry", "apiBaseUrl"],
  ADYEN: ["liveEndpointPrefix"],
  WORLDPAY: [],
  SUMUP: [
    "recurringPaymentsCertified",
    "merchantCountry",
    "googlePayMerchantId",
    "googlePayMerchantName",
  ],
}

function cleanPublicConfig(
  value: unknown,
  provider: PaymentProviderName,
  environment: PaymentProviderEnvironment
) {
  if (value === undefined || value === null) {
    if (
      provider === "STRIPE" ||
      provider === "REVOLUT" ||
      provider === "SQUARE" ||
      (provider === "ADYEN" && environment === "LIVE")
    ) invalidInput()
    return null
  }
  if (!isPlainObject(value)) invalidInput()
  const allowed = PUBLIC_CONFIG_KEYS[provider]
  if (Object.keys(value).some((key) => !allowed.includes(key))) invalidInput()
  if (provider === "STRIPE") {
    const key = value.publishableKey
    if (typeof key !== "string" || !/^pk_(?:test|live)_[A-Za-z0-9_]+$/.test(key.trim())) {
      invalidInput()
    }
    return Object.freeze({ publishableKey: key.trim() })
  }
  if (provider === "RYFT") {
    const key = value.publicKey
    if (typeof key !== "string" || !/^pk_[A-Za-z0-9_-]+$/.test(key.trim())) invalidInput()
    return Object.freeze({ publicKey: key.trim() })
  }
  if (provider === "REVOLUT") {
    const publicToken = value.publicToken
    if (
      typeof publicToken !== "string" ||
      !/^pk_[A-Za-z0-9_-]+$/.test(publicToken.trim())
    ) {
      invalidInput()
    }
    return Object.freeze({ publicToken: publicToken.trim() })
  }
  if (provider === "SQUARE") {
    const applicationId = value.applicationId
    const merchantCountry = value.merchantCountry
    if (
      typeof applicationId !== "string" ||
      !/^(?:sandbox-)?sq0id[bp]-[A-Za-z0-9_-]+$/.test(applicationId.trim()) ||
      typeof merchantCountry !== "string" ||
      !/^[A-Za-z]{2}$/.test(merchantCountry.trim())
    ) {
      invalidInput()
    }
    return Object.freeze({
      applicationId: applicationId.trim(),
      merchantCountry: merchantCountry.trim().toUpperCase(),
    })
  }
  if (provider === "SUMUP") {
    if (typeof value.recurringPaymentsCertified !== "boolean") invalidInput()
    const merchantCountry = value.merchantCountry
    if (
      merchantCountry !== undefined &&
      (typeof merchantCountry !== "string" ||
        !/^[A-Za-z]{2}$/.test(merchantCountry.trim()))
    ) invalidInput()
    const googlePayMerchantId = value.googlePayMerchantId
    const googlePayMerchantName = value.googlePayMerchantName
    if (
      (googlePayMerchantId === undefined) !==
        (googlePayMerchantName === undefined) ||
      (googlePayMerchantId !== undefined &&
        (typeof googlePayMerchantId !== "string" ||
          // Google's merchant identifier is letters and digits (for example BCR2DN...), not digits only.
          !/^[A-Za-z0-9]{12,32}$/.test(googlePayMerchantId.trim()))) ||
      (googlePayMerchantName !== undefined &&
        (typeof googlePayMerchantName !== "string" ||
          !googlePayMerchantName.trim() ||
          googlePayMerchantName.trim().length > 100 ||
          /[\r\n\0]/.test(googlePayMerchantName)))
    ) invalidInput()
    return Object.freeze({
      recurringPaymentsCertified: value.recurringPaymentsCertified,
      ...(merchantCountry
        ? { merchantCountry: merchantCountry.trim().toUpperCase() }
        : {}),
      ...(googlePayMerchantId && googlePayMerchantName
        ? {
            googlePayMerchantId: googlePayMerchantId.trim(),
            googlePayMerchantName: googlePayMerchantName.trim(),
          }
        : {}),
    })
  }
  if (provider === "CHECKOUT_COM") {
    const merchantCountry = value.merchantCountry
    if (typeof merchantCountry !== "string" || !/^[A-Za-z]{2}$/.test(merchantCountry.trim())) {
      invalidInput()
    }
    const result: Record<string, string> = {
      merchantCountry: merchantCountry.trim().toUpperCase(),
    }
    if (value.apiBaseUrl !== undefined) {
      if (typeof value.apiBaseUrl !== "string" || value.apiBaseUrl.length > 500) invalidInput()
      let url: URL
      try {
        url = new URL(value.apiBaseUrl)
      } catch {
        invalidInput()
      }
      const validHost =
        environment === "SANDBOX"
          ? url.hostname === "api.sandbox.checkout.com" ||
            url.hostname.endsWith(".api.sandbox.checkout.com")
          : url.hostname === "api.checkout.com" ||
            url.hostname.endsWith(".api.checkout.com")
      if (
        url.protocol !== "https:" ||
        !validHost ||
        url.username ||
        url.password ||
        (url.pathname !== "/" && url.pathname !== "") ||
        url.search ||
        url.hash
      ) {
        invalidInput()
      }
      result.apiBaseUrl = url.origin
    }
    return Object.freeze(result)
  }
  if (provider === "ADYEN") {
    const prefix = value.liveEndpointPrefix
    if (environment === "LIVE") {
      if (
        typeof prefix !== "string" ||
        !/^[A-Za-z0-9](?:[A-Za-z0-9-]{1,61}[A-Za-z0-9])$/.test(prefix.trim())
      ) {
        invalidInput()
      }
      return Object.freeze({ liveEndpointPrefix: prefix.trim() })
    }
    if (prefix !== undefined) invalidInput()
    return Object.freeze({})
  }
  return Object.freeze({})
}

export function parseCreateProviderAccountInput(value: unknown) {
  if (!isPlainObject(value)) invalidInput()
  exactKeys(
    value,
    [
      "provider",
      "environment",
      "externalMerchantAccountId",
      "label",
      "defaultCurrency",
      "credential",
      "publicConfig",
    ],
    ["provider", "environment", "externalMerchantAccountId", "label", "credential"]
  )
  let provider: PaymentProviderName
  try {
    provider = parseSupportedPaymentProvider(value.provider)
  } catch {
    invalidInput()
  }
  const environment = cleanEnvironment(value.environment)
  const credential = cleanCredentialInput(value.credential, provider, environment, {
    requireWebhookSecret: false,
  })
  if (!paymentProviderCatalogAcceptsAuthScheme(provider, credential.authScheme)) {
    invalidInput()
  }
  return Object.freeze({
    provider,
    environment,
    externalMerchantAccountId: cleanString(value.externalMerchantAccountId, 200),
    label: cleanString(value.label, 80),
    defaultCurrency: cleanCurrency(value.defaultCurrency),
    credential,
    publicConfig: cleanPublicConfig(value.publicConfig, provider, environment),
  })
}

export function parseRotateProviderAccountInput(
  value: unknown,
  account: Pick<InternalProviderAccount, "provider" | "environment">
) {
  if (!isPlainObject(value)) invalidInput()
  exactKeys(value, ["credential", "publicConfig"], ["credential"])
  return Object.freeze({
    credential: cleanCredentialInput(
      value.credential,
      account.provider,
      account.environment,
      { requireWebhookSecret: true }
    ),
    publicConfig:
      value.publicConfig === undefined
        ? undefined
        : cleanPublicConfig(value.publicConfig, account.provider, account.environment),
  })
}

function connectionTypeFor(authScheme: PaymentCredentialAuthScheme) {
  return authScheme === "OAUTH2" ? ("OAUTH" as const) : ("API_CREDENTIALS" as const)
}

export function deriveProviderAccountStatus(health: ProviderAccountHealth): ProviderAccountStatus {
  if (
    health.valid &&
    health.chargesEnabled &&
    health.payoutsEnabled !== false
  ) return "ACTIVE"
  if (health.valid && health.chargesEnabled) return "RESTRICTED"
  return "ACTION_REQUIRED"
}

export function preserveProviderAccountNewPaymentAcceptance(input: {
  currentlyAcceptsNewPayments: boolean
  nextStatus: ProviderAccountStatus
}) {
  return input.currentlyAcceptsNewPayments && input.nextStatus === "ACTIVE"
}

function healthWrite(adapter: PaymentProviderAdapter, health: ProviderAccountHealth): ProviderHealthWrite {
  const now = new Date()
  const providerCapabilities = new Set(health.capabilities)
  const status = deriveProviderAccountStatus(health)
  const capabilityStatus: ProviderCapabilityStatus =
    status === "ACTIVE" ? "AVAILABLE" : status === "RESTRICTED" ? "RESTRICTED" : "PENDING"
  const capabilities = [...adapter.capabilities].map((capability) => ({
    capability,
    ...providerWebhookCapabilityFromAccountHealth({
      provider: adapter.provider,
      capability,
      providerReported:
        providerCapabilities.has(capability) &&
        paymentProviderAdapterCapabilityIsExecutable(adapter, capability) === true,
      accountCapabilityStatus: capabilityStatus,
      accountVerifiedAt: now,
    }),
  }))
  return Object.freeze({
    status,
    defaultCurrency: cleanCurrency(health.defaultCurrency),
    supportedCurrencies: health.defaultCurrency ? [cleanCurrency(health.defaultCurrency)!] : [],
    rawCapabilities: PAYMENT_PROVIDER_CAPABILITIES.filter((capability) =>
      providerCapabilities.has(capability)
    ),
    lastValidatedAt: now,
    lastHealthAt: now,
    capabilities,
  })
}

function activeCredential(account: InternalProviderAccount) {
  return account.credentialVersions.find((credential) => credential.status === "ACTIVE") || null
}

function adapterContext(input: {
  account: Pick<InternalProviderAccount, "id" | "studioId" | "provider" | "environment" | "externalMerchantAccountId" | "ownership" | "connectionType">
  credential: Pick<InternalProviderCredential, "version" | "credentialRef" | "publicConfig">
  payload: PaymentProviderCredentialPayload
}): ProviderExecutionContext {
  return {
    account: {
      providerAccountId: input.account.id,
      provider: input.account.provider,
      accountScopeId: input.account.externalMerchantAccountId,
      externalMerchantAccountId: input.account.externalMerchantAccountId,
      ownership: input.account.ownership,
      connectionType: input.account.connectionType,
      credentialRef: input.credential.credentialRef,
      credentialVersion: input.credential.version,
      publicConfig: input.credential.publicConfig || undefined,
      environment: input.account.environment,
      studioId: input.account.studioId,
      locationId: null,
    },
    credentials: input.payload.secrets,
  }
}

function assertMatchingMerchant(health: ProviderAccountHealth, expectedMerchantId: string) {
  if (!health.merchantId || health.merchantId !== expectedMerchantId) {
    throw new PaymentProviderAccountError("ACCOUNT_VALIDATION_FAILED")
  }
}

async function bestEffortRevoke(vault: ProviderCredentialVaultPort, credentialRef: string) {
  try {
    await vault.revoke(credentialRef)
  } catch {
    // The caller surfaces the original safe error. A failed cleanup entry has no database
    // pointer and remains encrypted for a later operational vault-inventory cleanup.
  }
}

export class PaymentProviderAccountService {
  constructor(
    private readonly repository: PaymentProviderAccountRepository,
    private readonly vault: ProviderCredentialVaultPort,
    private readonly registry: PaymentProviderRegistry,
    private readonly liveProviderEnabled: (provider: PaymentProviderName) => boolean =
      isLivePaymentProviderEnabled
  ) {}

  async catalog(studioId: string) {
    const accounts = await this.repository.listPublic(studioId)
    const configuredProviders = new Set(
      accounts
        .filter((account) => account.status !== "DISABLED" && account.status !== "REVOKED")
        .map((account) => account.provider)
    )
    const runtimeProviders = new Set(this.registry.configuredProviders())
    return PAYMENT_PROVIDER_CATALOG.map((entry) => ({
      ...entry,
      configured: configuredProviders.has(entry.provider),
      certified: false,
      accountVerificationAvailable: runtimeProviders.has(entry.provider),
      readiness: buildPaymentProviderReadiness({
        provider: entry.provider,
        adapter: this.registry.find(entry.provider),
        liveEnabled: this.liveProviderEnabled(entry.provider),
      }),
    }))
  }

  listAccounts(studioId: string) {
    return this.repository.listPublic(studioId)
  }

  async create(studioId: string, userId: string, rawInput: unknown) {
    const input = parseCreateProviderAccountInput(rawInput)
    getProviderCatalogEntry(input.provider)
    if (input.environment === "LIVE" && !this.liveProviderEnabled(input.provider)) {
      throw new PaymentProviderAccountError("PROVIDER_NOT_AVAILABLE")
    }
    let adapter: PaymentProviderAdapter
    try {
      adapter = this.registry.get(input.provider)
    } catch {
      throw new PaymentProviderAccountError("PROVIDER_NOT_AVAILABLE")
    }

    const stored = await this.vault.store(input.credential)
    const provisional: InternalProviderAccount = {
      id: "pending-provider-account-verification",
      studioId,
      provider: input.provider,
      environment: input.environment,
      externalMerchantAccountId: input.externalMerchantAccountId,
      label: input.label,
      ownership: "STUDIO_OWNED",
      connectionType: connectionTypeFor(input.credential.authScheme),
      status: "VERIFYING",
      metadata: null,
      credentialVersions: [],
    }

    let health: ProviderAccountHealth
    try {
      health = await adapter.inspectAccount(
        adapterContext({
          account: provisional,
          credential: {
            version: 1,
            credentialRef: stored.credentialRef,
            publicConfig: input.publicConfig,
          },
          payload: input.credential,
        })
      )
      assertMatchingMerchant(health, input.externalMerchantAccountId)
    } catch (error) {
      await bestEffortRevoke(this.vault, stored.credentialRef)
      if (error instanceof PaymentProviderAccountError) throw error
      throw new PaymentProviderAccountError("ACCOUNT_VALIDATION_FAILED")
    }

    try {
      return await this.repository.createValidated({
        studioId,
        userId,
        provider: input.provider,
        environment: input.environment,
        externalMerchantAccountId: health.merchantId!,
        label: input.label,
        connectionType: connectionTypeFor(input.credential.authScheme),
        credential: stored,
        publicConfig: input.publicConfig,
        requestedDefaultCurrency: input.defaultCurrency,
        health: healthWrite(adapter, health),
      })
    } catch (error) {
      await bestEffortRevoke(this.vault, stored.credentialRef)
      if (error instanceof PaymentProviderAccountError) throw error
      throw new PaymentProviderAccountError("ACCOUNT_PERSISTENCE_FAILED")
    }
  }

  async rotate(studioId: string, userId: string, accountId: string, rawInput: unknown) {
    const account = await this.requireMutableAccount(studioId, accountId)
    const current = activeCredential(account)
    if (!current) throw new PaymentProviderAccountError("ACCOUNT_STATE_CONFLICT")
    const input = parseRotateProviderAccountInput(rawInput, account)
    if (input.credential.authScheme !== current.authScheme) {
      throw new PaymentProviderAccountError("INVALID_INPUT")
    }
    const adapter = this.requireAdapter(account.provider)
    const replacementPublicConfig =
      input.publicConfig === undefined ? current.publicConfig : input.publicConfig
    const rotation = await this.vault.rotate({
      currentCredentialRef: current.credentialRef,
      replacement: input.credential,
    })

    let health: ProviderAccountHealth
    try {
      health = await adapter.inspectAccount(
        adapterContext({
          account,
          credential: {
            version: current.version + 1,
            credentialRef: rotation.replacement.credentialRef,
            publicConfig: replacementPublicConfig,
          },
          payload: input.credential,
        })
      )
      assertMatchingMerchant(health, account.externalMerchantAccountId)
    } catch (error) {
      await bestEffortRevoke(this.vault, rotation.replacement.credentialRef)
      if (error instanceof PaymentProviderAccountError) throw error
      throw new PaymentProviderAccountError("ACCOUNT_VALIDATION_FAILED")
    }

    try {
      return await this.repository.rotateValidated({
        studioId,
        userId,
        accountId,
        credential: rotation.replacement,
        publicConfig: replacementPublicConfig,
        health: healthWrite(adapter, health),
      })
    } catch (error) {
      await bestEffortRevoke(this.vault, rotation.replacement.credentialRef)
      if (error instanceof PaymentProviderAccountError) throw error
      throw new PaymentProviderAccountError("ACCOUNT_PERSISTENCE_FAILED")
    }
  }

  async revalidate(studioId: string, accountId: string) {
    const account = await this.requireMutableAccount(studioId, accountId)
    const current = activeCredential(account)
    if (!current) throw new PaymentProviderAccountError("ACCOUNT_STATE_CONFLICT")
    const authScheme = current.authScheme as PaymentCredentialAuthScheme
    if (
      !PAYMENT_CREDENTIAL_AUTH_SCHEMES.includes(authScheme) ||
      !paymentProviderCredentialAuthSchemeIsSupported(account.provider, authScheme)
    ) {
      throw new PaymentProviderAccountError("ACCOUNT_STATE_CONFLICT")
    }
    const payload = await this.vault.read(current.credentialRef, {
      provider: account.provider,
      environment: account.environment,
      authScheme,
    })
    const adapter = this.requireAdapter(account.provider)
    let health: ProviderAccountHealth
    try {
      health = await adapter.inspectAccount(
        adapterContext({ account, credential: current, payload })
      )
      assertMatchingMerchant(health, account.externalMerchantAccountId)
    } catch (error) {
      if (error instanceof PaymentProviderAccountError) throw error
      throw new PaymentProviderAccountError("ACCOUNT_VALIDATION_FAILED")
    }
    return this.repository.updateHealth({
      studioId,
      accountId,
      credentialVersionId: current.id,
      health: healthWrite(adapter, health),
    })
  }

  async disable(studioId: string, accountId: string) {
    const internal = await this.repository.findInternal(studioId, accountId)
    if (!internal) throw new PaymentProviderAccountError("ACCOUNT_NOT_FOUND")
    if (
      internal.ownership !== "STUDIO_OWNED" ||
      internal.connectionType === "LEGACY_CONNECT" ||
      internal.status === "REVOKED"
    ) {
      throw new PaymentProviderAccountError("ACCOUNT_STATE_CONFLICT")
    }
    const safelyTransitioned =
      internal.status === "DISABLED" &&
      storedProviderAccountTransitionMode(internal.metadata)
    if (!safelyTransitioned) {
      const assessment = assessProviderAccountDeactivation(
        await this.repository.deactivationBlockers(studioId, accountId)
      )
      if (!assessment.canRevokeCredentials) {
        throw new PaymentProviderAccountError("ACCOUNT_DEPENDENCIES_ACTIVE")
      }
    }
    const account = await this.repository.disable(studioId, accountId)
    if (!account) throw new PaymentProviderAccountError("ACCOUNT_NOT_FOUND")
    return account
  }

  private requireAdapter(provider: PaymentProviderName) {
    try {
      return this.registry.get(provider)
    } catch {
      throw new PaymentProviderAccountError("PROVIDER_NOT_AVAILABLE")
    }
  }

  private async requireMutableAccount(studioId: string, accountId: string) {
    const account = await this.repository.findInternal(studioId, accountId)
    if (!account) throw new PaymentProviderAccountError("ACCOUNT_NOT_FOUND")
    if (
      account.ownership !== "STUDIO_OWNED" ||
      account.connectionType === "LEGACY_CONNECT" ||
      account.status === "DISABLED" ||
      account.status === "REVOKED"
    ) {
      throw new PaymentProviderAccountError("ACCOUNT_STATE_CONFLICT")
    }
    return account
  }
}
