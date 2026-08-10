import { randomUUID } from "node:crypto"
import {
  PAYMENT_PROVIDERS,
  type PaymentProviderEnvironment,
  type PaymentProviderName,
} from "./provider-types"

export const PAYMENT_CREDENTIAL_AUTH_SCHEMES = [
  "API_KEY",
  "OAUTH2",
  "BASIC",
  "KEY_PAIR",
] as const

export type PaymentCredentialAuthScheme =
  (typeof PAYMENT_CREDENTIAL_AUTH_SCHEMES)[number]

export type PaymentProviderCredentialPayload = Readonly<{
  schemaVersion: 1
  provider: PaymentProviderName
  environment: PaymentProviderEnvironment
  authScheme: PaymentCredentialAuthScheme
  secrets: Readonly<Record<string, string>>
}>

export type PaymentCredentialBackendKind = "postgres-vault" | "memory"

declare const paymentCredentialRefBrand: unique symbol
export type PaymentCredentialRef = string & {
  readonly [paymentCredentialRefBrand]: true
}

export type ParsedPaymentCredentialRef = Readonly<{
  backend: PaymentCredentialBackendKind
  id: string
}>

export type StoredPaymentCredential = Readonly<{
  credentialRef: PaymentCredentialRef
  provider: PaymentProviderName
  environment: PaymentProviderEnvironment
  authScheme: PaymentCredentialAuthScheme
  expiresAt: Date | null
}>

export type PublicPaymentCredentialSummary = Readonly<{
  configured: true
  provider: PaymentProviderName
  environment: PaymentProviderEnvironment
  authScheme: PaymentCredentialAuthScheme
}>

export type PaymentCredentialVaultErrorCode =
  | "PAYMENT_CREDENTIAL_INVALID_PAYLOAD"
  | "PAYMENT_CREDENTIAL_INVALID_REFERENCE"
  | "PAYMENT_CREDENTIAL_BACKEND_MISMATCH"
  | "PAYMENT_CREDENTIAL_NOT_FOUND"
  | "PAYMENT_CREDENTIAL_SCOPE_MISMATCH"
  | "PAYMENT_CREDENTIAL_BACKEND_UNAVAILABLE"
  | "PAYMENT_CREDENTIAL_BACKEND_FAILURE"

const SAFE_ERROR_MESSAGES: Record<PaymentCredentialVaultErrorCode, string> = {
  PAYMENT_CREDENTIAL_INVALID_PAYLOAD: "Payment provider credentials are invalid.",
  PAYMENT_CREDENTIAL_INVALID_REFERENCE: "Payment provider credential reference is invalid.",
  PAYMENT_CREDENTIAL_BACKEND_MISMATCH:
    "Payment provider credential storage is not configured for this reference.",
  PAYMENT_CREDENTIAL_NOT_FOUND: "Payment provider credentials are unavailable.",
  PAYMENT_CREDENTIAL_SCOPE_MISMATCH:
    "Payment provider credentials do not match the requested account scope.",
  PAYMENT_CREDENTIAL_BACKEND_UNAVAILABLE:
    "Secure payment credential storage is unavailable.",
  PAYMENT_CREDENTIAL_BACKEND_FAILURE:
    "Secure payment credential storage could not complete the operation.",
}

export class PaymentCredentialVaultError extends Error {
  readonly retryable: boolean

  constructor(readonly code: PaymentCredentialVaultErrorCode) {
    super(SAFE_ERROR_MESSAGES[code])
    this.name = "PaymentCredentialVaultError"
    this.retryable =
      code === "PAYMENT_CREDENTIAL_BACKEND_UNAVAILABLE" ||
      code === "PAYMENT_CREDENTIAL_BACKEND_FAILURE"
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      retryable: this.retryable,
    }
  }
}

type CredentialSchema = Readonly<{
  required: readonly string[]
  allowed: readonly string[]
}>

const COMMON_API_KEY_FIELDS = [
  "apiKey",
  "apiSecret",
  "clientSecret",
  "secretKey",
  "webhookSecret",
] as const

const COMMON_OAUTH_FIELDS = [
  "accessToken",
  "accessTokenExpiresAt",
  "clientId",
  "clientSecret",
  "refreshToken",
  "refreshTokenExpiresAt",
  "tokenType",
  "webhookSecret",
] as const

const CREDENTIAL_SCHEMAS: Readonly<
  Record<PaymentProviderName, Partial<Record<PaymentCredentialAuthScheme, CredentialSchema>>>
> = {
  STRIPE: {
    API_KEY: { required: ["secretKey"], allowed: COMMON_API_KEY_FIELDS },
    OAUTH2: { required: ["accessToken"], allowed: COMMON_OAUTH_FIELDS },
  },
  RYFT: {
    API_KEY: { required: ["apiKey"], allowed: COMMON_API_KEY_FIELDS },
  },
  REVOLUT: {
    API_KEY: { required: ["apiKey"], allowed: COMMON_API_KEY_FIELDS },
  },
  MOLLIE: {
    API_KEY: { required: ["apiKey"], allowed: COMMON_API_KEY_FIELDS },
    OAUTH2: { required: ["accessToken"], allowed: COMMON_OAUTH_FIELDS },
  },
  SQUARE: {
    OAUTH2: {
      required: ["accessToken"],
      allowed: COMMON_OAUTH_FIELDS,
    },
  },
  PAYPAL: {
    KEY_PAIR: {
      // PayPal only issues the Webhook ID after the account-specific Current URL
      // has been registered. Initial account verification therefore uses the app
      // credentials; credential rotation requires webhookId before routing.
      required: ["clientId", "clientSecret"],
      allowed: ["clientId", "clientSecret", "webhookId"],
    },
  },
  PAYPAL_BRAINTREE: {
    KEY_PAIR: {
      required: ["privateKey", "publicKey"],
      allowed: ["privateKey", "publicKey", "webhookSecret"],
    },
  },
  CHECKOUT_COM: {
    API_KEY: { required: ["secretKey"], allowed: COMMON_API_KEY_FIELDS },
  },
  ADYEN: {
    API_KEY: { required: ["apiKey"], allowed: COMMON_API_KEY_FIELDS },
  },
  WORLDPAY: {
    API_KEY: { required: ["apiKey"], allowed: COMMON_API_KEY_FIELDS },
    BASIC: {
      required: ["password", "username"],
      allowed: ["password", "username", "webhookSecret"],
    },
  },
  SUMUP: {
    API_KEY: {
      required: ["apiKey"],
      allowed: COMMON_API_KEY_FIELDS,
    },
    OAUTH2: {
      required: [
        "accessToken",
        "accessTokenExpiresAt",
        "clientId",
        "clientSecret",
        "refreshToken",
      ],
      allowed: COMMON_OAUTH_FIELDS,
    },
  },
}

export function paymentProviderCredentialAuthSchemeIsSupported(
  provider: PaymentProviderName,
  authScheme: unknown
): authScheme is PaymentCredentialAuthScheme {
  return (
    isAuthScheme(authScheme) &&
    Object.prototype.hasOwnProperty.call(CREDENTIAL_SCHEMAS[provider], authScheme)
  )
}

const PAYLOAD_KEYS = [
  "authScheme",
  "environment",
  "provider",
  "schemaVersion",
  "secrets",
] as const
const MAX_SECRET_VALUE_BYTES = 32 * 1024
const MAX_SERIALIZED_PAYLOAD_BYTES = 96 * 1024
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const CREDENTIAL_REF_PATTERN =
  /^pcv1:(postgres-vault|memory):([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/

function invalidPayload(): never {
  throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_INVALID_PAYLOAD")
}

function invalidReference(): never {
  throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_INVALID_REFERENCE")
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]) {
  const actual = Object.keys(value).sort()
  const canonicalExpected = [...expected].sort()
  return (
    actual.length === canonicalExpected.length &&
    actual.every((key, index) => key === canonicalExpected[index])
  )
}

function isPaymentProviderName(value: unknown): value is PaymentProviderName {
  return (
    typeof value === "string" &&
    PAYMENT_PROVIDERS.includes(value as PaymentProviderName)
  )
}

function isEnvironment(value: unknown): value is PaymentProviderEnvironment {
  return value === "SANDBOX" || value === "LIVE"
}

function isAuthScheme(value: unknown): value is PaymentCredentialAuthScheme {
  return (
    typeof value === "string" &&
    PAYMENT_CREDENTIAL_AUTH_SCHEMES.includes(value as PaymentCredentialAuthScheme)
  )
}

function isSafeSecretValue(value: unknown): value is string {
  if (typeof value !== "string" || value.trim().length === 0) return false
  if (Buffer.byteLength(value, "utf8") > MAX_SECRET_VALUE_BYTES) return false
  // Newlines and tabs are valid in PEM credentials. Other control characters are not.
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
}

function isCanonicalIsoDate(value: string) {
  const parsed = new Date(value)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value
}

export function validatePaymentProviderCredentialPayload(
  value: unknown,
  expected?: {
    provider?: PaymentProviderName
    environment?: PaymentProviderEnvironment
    authScheme?: PaymentCredentialAuthScheme
  }
): PaymentProviderCredentialPayload {
  if (!isPlainObject(value) || !hasExactKeys(value, PAYLOAD_KEYS)) invalidPayload()
  if (value.schemaVersion !== 1) invalidPayload()
  if (!isPaymentProviderName(value.provider)) invalidPayload()
  if (!isEnvironment(value.environment)) invalidPayload()
  if (!isAuthScheme(value.authScheme)) invalidPayload()
  if (!isPlainObject(value.secrets)) invalidPayload()

  if (
    (expected?.provider && value.provider !== expected.provider) ||
    (expected?.environment && value.environment !== expected.environment) ||
    (expected?.authScheme && value.authScheme !== expected.authScheme)
  ) {
    throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_SCOPE_MISMATCH")
  }

  const schema = CREDENTIAL_SCHEMAS[value.provider][value.authScheme]
  if (!schema) invalidPayload()

  const secretKeys = Object.keys(value.secrets).sort()
  if (secretKeys.length === 0 || secretKeys.length > schema.allowed.length) invalidPayload()
  if (secretKeys.some((key) => !schema.allowed.includes(key))) invalidPayload()
  if (schema.required.some((key) => !secretKeys.includes(key))) invalidPayload()
  if (value.provider === "SQUARE" && value.authScheme === "OAUTH2") {
    const refreshFields = [
      "accessTokenExpiresAt",
      "clientId",
      "clientSecret",
      "refreshToken",
      "refreshTokenExpiresAt",
    ]
    const hasRefreshMaterial = refreshFields.some((key) => secretKeys.includes(key))
    const completeRefreshMaterial = [
      "accessTokenExpiresAt",
      "clientId",
      "clientSecret",
      "refreshToken",
    ].every((key) => secretKeys.includes(key))
    if (hasRefreshMaterial !== completeRefreshMaterial) invalidPayload()
  }

  const canonicalSecrets: Record<string, string> = {}
  let totalSecretBytes = 0
  for (const key of secretKeys) {
    const secretValue = value.secrets[key]
    if (!isSafeSecretValue(secretValue)) invalidPayload()
    if (
      (key === "accessTokenExpiresAt" || key === "refreshTokenExpiresAt") &&
      !isCanonicalIsoDate(secretValue)
    ) {
      invalidPayload()
    }
    if (key === "tokenType" && !/^[A-Za-z][A-Za-z0-9._-]{0,31}$/.test(secretValue)) {
      invalidPayload()
    }
    totalSecretBytes += Buffer.byteLength(key, "utf8") + Buffer.byteLength(secretValue, "utf8")
    canonicalSecrets[key] = secretValue
  }
  if (totalSecretBytes > MAX_SERIALIZED_PAYLOAD_BYTES) invalidPayload()

  return Object.freeze({
    schemaVersion: 1 as const,
    provider: value.provider,
    environment: value.environment,
    authScheme: value.authScheme,
    secrets: Object.freeze(canonicalSecrets),
  })
}

export function serializePaymentProviderCredentialPayload(value: unknown) {
  const payload = validatePaymentProviderCredentialPayload(value)
  // The validator inserts all fields and secret keys in a deterministic order.
  const serialized = JSON.stringify({
    schemaVersion: payload.schemaVersion,
    provider: payload.provider,
    environment: payload.environment,
    authScheme: payload.authScheme,
    secrets: payload.secrets,
  })
  if (Buffer.byteLength(serialized, "utf8") > MAX_SERIALIZED_PAYLOAD_BYTES) {
    invalidPayload()
  }
  return serialized
}

export function deserializePaymentProviderCredentialPayload(
  serialized: unknown,
  expected?: {
    provider?: PaymentProviderName
    environment?: PaymentProviderEnvironment
    authScheme?: PaymentCredentialAuthScheme
  }
) {
  if (
    typeof serialized !== "string" ||
    serialized.length === 0 ||
    Buffer.byteLength(serialized, "utf8") > MAX_SERIALIZED_PAYLOAD_BYTES
  ) {
    invalidPayload()
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(serialized)
  } catch {
    invalidPayload()
  }
  return validatePaymentProviderCredentialPayload(parsed, expected)
}

export function parsePaymentCredentialRef(value: unknown): ParsedPaymentCredentialRef {
  if (typeof value !== "string") invalidReference()
  const match = CREDENTIAL_REF_PATTERN.exec(value)
  if (!match) invalidReference()
  return Object.freeze({
    backend: match[1] as PaymentCredentialBackendKind,
    id: match[2],
  })
}

export function formatPaymentCredentialRef(
  backend: PaymentCredentialBackendKind,
  id: string
): PaymentCredentialRef {
  if ((backend !== "postgres-vault" && backend !== "memory") || !UUID_PATTERN.test(id)) {
    invalidReference()
  }
  return `pcv1:${backend}:${id}` as PaymentCredentialRef
}

export function assertPaymentCredentialBackendId(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) invalidReference()
  return value
}

export function toPaymentCredentialPersistencePointer(
  credential: StoredPaymentCredential
): Readonly<{ credentialRef: PaymentCredentialRef; authScheme: PaymentCredentialAuthScheme }> {
  // Deliberately the only persistence helper in this module: no secret material can be
  // spread into PaymentProviderAccount or PaymentProviderCredentialVersion writes.
  return Object.freeze({
    credentialRef: credential.credentialRef,
    authScheme: credential.authScheme,
  })
}

export function toPublicPaymentCredentialSummary(
  credential: StoredPaymentCredential
): PublicPaymentCredentialSummary {
  // API responses do not need the opaque reference and must never include credential values.
  return Object.freeze({
    configured: true,
    provider: credential.provider,
    environment: credential.environment,
    authScheme: credential.authScheme,
  })
}

export interface PaymentCredentialSecretBackend {
  readonly kind: PaymentCredentialBackendKind
  create(serializedPayload: string): Promise<string>
  read(id: string): Promise<string | null>
  replace(id: string, serializedPayload: string): Promise<boolean>
  revoke(id: string): Promise<boolean>
}

function backendFailure(error: unknown): never {
  if (
    error instanceof PaymentCredentialVaultError &&
    (error.code === "PAYMENT_CREDENTIAL_BACKEND_UNAVAILABLE" ||
      error.code === "PAYMENT_CREDENTIAL_BACKEND_FAILURE")
  ) {
    throw error
  }
  // Never attach the backend error as a cause: database/client errors can contain bound values.
  throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_BACKEND_FAILURE")
}

export class PaymentProviderCredentialVault {
  constructor(private readonly backend: PaymentCredentialSecretBackend) {}

  async store(value: unknown): Promise<StoredPaymentCredential> {
    const payload = validatePaymentProviderCredentialPayload(value)
    const serialized = serializePaymentProviderCredentialPayload(payload)
    let id: string
    try {
      id = assertPaymentCredentialBackendId(await this.backend.create(serialized))
    } catch (error) {
      backendFailure(error)
    }
    return this.storedCredential(payload, formatPaymentCredentialRef(this.backend.kind, id))
  }

  async read(
    credentialRef: unknown,
    expected?: {
      provider?: PaymentProviderName
      environment?: PaymentProviderEnvironment
      authScheme?: PaymentCredentialAuthScheme
    }
  ): Promise<PaymentProviderCredentialPayload> {
    const reference = this.referenceForThisBackend(credentialRef)
    let serialized: string | null
    try {
      serialized = await this.backend.read(reference.id)
    } catch (error) {
      backendFailure(error)
    }
    if (serialized === null) {
      throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_NOT_FOUND")
    }
    return deserializePaymentProviderCredentialPayload(serialized, expected)
  }

  async rotate(input: {
    currentCredentialRef: unknown
    replacement: unknown
  }): Promise<{
    previousCredentialRef: PaymentCredentialRef
    replacement: StoredPaymentCredential
  }> {
    const currentReference = this.referenceForThisBackend(input.currentCredentialRef)
    const replacement = validatePaymentProviderCredentialPayload(input.replacement)
    await this.read(input.currentCredentialRef, {
      provider: replacement.provider,
      environment: replacement.environment,
      authScheme: replacement.authScheme,
    })
    const storedReplacement = await this.store(replacement)
    return Object.freeze({
      previousCredentialRef: formatPaymentCredentialRef(
        currentReference.backend,
        currentReference.id
      ),
      replacement: storedReplacement,
    })
  }

  async refreshOAuthCredentials(input: {
    credentialRef: unknown
    replacement: unknown
  }): Promise<StoredPaymentCredential> {
    const reference = this.referenceForThisBackend(input.credentialRef)
    const replacement = validatePaymentProviderCredentialPayload(input.replacement)
    if (replacement.authScheme !== "OAUTH2") invalidPayload()
    await this.read(input.credentialRef, {
      provider: replacement.provider,
      environment: replacement.environment,
      authScheme: "OAUTH2",
    })

    let replaced: boolean
    try {
      replaced = await this.backend.replace(
        reference.id,
        serializePaymentProviderCredentialPayload(replacement)
      )
    } catch (error) {
      backendFailure(error)
    }
    if (!replaced) throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_NOT_FOUND")
    return this.storedCredential(
      replacement,
      formatPaymentCredentialRef(reference.backend, reference.id)
    )
  }

  async revoke(credentialRef: unknown): Promise<{ revoked: boolean }> {
    const reference = this.referenceForThisBackend(credentialRef)
    let revoked: boolean
    try {
      revoked = await this.backend.revoke(reference.id)
    } catch (error) {
      backendFailure(error)
    }
    return Object.freeze({ revoked })
  }

  private referenceForThisBackend(value: unknown) {
    const reference = parsePaymentCredentialRef(value)
    if (reference.backend !== this.backend.kind) {
      throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_BACKEND_MISMATCH")
    }
    return reference
  }

  private storedCredential(
    payload: PaymentProviderCredentialPayload,
    credentialRef: PaymentCredentialRef
  ): StoredPaymentCredential {
    const expiresAtValue = payload.secrets.accessTokenExpiresAt
    return Object.freeze({
      credentialRef,
      provider: payload.provider,
      environment: payload.environment,
      authScheme: payload.authScheme,
      expiresAt: expiresAtValue ? new Date(expiresAtValue) : null,
    })
  }
}

export class InMemoryPaymentCredentialBackend implements PaymentCredentialSecretBackend {
  readonly kind = "memory" as const
  private readonly values = new Map<string, string>()

  constructor(private readonly idFactory: () => string = randomUUID) {}

  async create(serializedPayload: string) {
    const id = assertPaymentCredentialBackendId(this.idFactory())
    if (this.values.has(id)) {
      throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_BACKEND_FAILURE")
    }
    this.values.set(id, serializedPayload)
    return id
  }

  async read(id: string) {
    assertPaymentCredentialBackendId(id)
    return this.values.get(id) ?? null
  }

  async replace(id: string, serializedPayload: string) {
    assertPaymentCredentialBackendId(id)
    if (!this.values.has(id)) return false
    this.values.set(id, serializedPayload)
    return true
  }

  async revoke(id: string) {
    assertPaymentCredentialBackendId(id)
    return this.values.delete(id)
  }
}
