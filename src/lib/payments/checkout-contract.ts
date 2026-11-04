import { createHmac, timingSafeEqual } from "node:crypto"
import type { PaymentProviderName } from "./provider-types"
import { assertMinorAmount, normalizePaymentCurrency } from "./provider-types"

export const CHECKOUT_PURPOSES = [
  "BOOKING",
  "CREDIT_PURCHASE",
  "GIFT_CREDIT_PURCHASE",
  "VAULT_PLAN_ACCESS",
  "VAULT_COURSE",
  "STORE_ORDER",
  "MEMBERSHIP_PAYMENT_METHOD_UPDATE",
  "MEMBERSHIP_ARRANGEMENT",
  "MANUAL_CUSTOMER_ACTION",
] as const

export type CheckoutPurpose = (typeof CHECKOUT_PURPOSES)[number]
export type CheckoutStatus =
  | "REQUIRES_ACTION"
  | "PROCESSING"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELED"
  | "MANUAL_REVIEW"

export function parseProviderCheckoutRequestMetadata(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (
    record.version !== 1 ||
    typeof record.purpose !== "string" ||
    !CHECKOUT_PURPOSES.includes(record.purpose as CheckoutPurpose) ||
    typeof record.clientReturnUrl !== "string" ||
    (record.clientCancelUrl !== null &&
      typeof record.clientCancelUrl !== "string") ||
    (record.locationId !== null && typeof record.locationId !== "string")
  ) {
    return null
  }
  return record as {
    version: 1
    purpose: CheckoutPurpose
    clientReturnUrl: string
    clientCancelUrl: string | null
    locationId: string | null
  }
}

export type HostedRedirectPresentation = {
  kind: "HOSTED_REDIRECT"
  url: string
  expiresAt: string | null
}

export type CheckoutPresentation =
  | HostedRedirectPresentation
  | {
      kind: "EMBEDDED_WEB"
      sdk: "STRIPE" | "SUMUP" | "SQUARE" | "REVOLUT" | "MOLLIE" | "PAYPAL"
      clientSecret: string
      publicKey: string
      sessionId: string
      providerConfig?: Record<string, unknown>
      fallback: HostedRedirectPresentation | null
    }
  | {
      kind: "NATIVE_STRIPE"
      intent: "PAYMENT" | "SETUP"
      clientSecret: string
      customerId: string | null
      ephemeralKeySecret: string | null
      customerSessionClientSecret?: string | null
      publishableKey: string
      stripeAccountId: string | null
      merchantDisplayName: string
      returnUrl: string
      fallback: HostedRedirectPresentation | null
    }

export type CheckoutEnvelope = {
  version: 1
  checkoutId: string
  provider: PaymentProviderName
  purpose: CheckoutPurpose
  status: CheckoutStatus
  amount: { minor: number; currency: string } | null
  presentation: CheckoutPresentation | null
  /**
   * A short-lived CURRENT-owned page that renders an EMBEDDED_WEB
   * presentation. Native apps use this instead of collecting or relaying card
   * data themselves.
   */
  presentUrl: string
  /**
   * SumUp only, and only when SUMUP_PAYMENT_HOST is set: the same signed
   * payment page on SumUp's own payment address, where Apple Pay works.
   * Never present for any other processor.
   */
  walletHandoffUrl?: string
  statusUrl: string
  completeUrl: string
  abandonUrl: string
  cancelUrl: string | null
  savedPaymentMethods?: ReadonlyArray<{
    id: string
    type: string
    brand: string | null
    last4: string | null
    expiryMonth: number | null
    expiryYear: number | null
    isDefault: boolean
  }>
}

export const CHECKOUT_CLIENT_CAPABILITIES = [
  "HOSTED_REDIRECT",
  "EMBEDDED_WEB_V1",
  "NATIVE_STRIPE_V1",
] as const
export type CheckoutClientCapability = (typeof CHECKOUT_CLIENT_CAPABILITIES)[number]

export class CheckoutContractError extends Error {
  readonly code = "CHECKOUT_CONTRACT_ERROR"

  constructor(message: string) {
    super(message)
    this.name = "CheckoutContractError"
  }
}

function requiredString(value: unknown, field: string, maxLength = 2048) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength || /[\r\n\0]/.test(value)) {
    throw new CheckoutContractError(`${field} is invalid`)
  }
  return value.trim()
}

function parseHttpsUrl(value: unknown, field: string) {
  const raw = requiredString(value, field, 4096)
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new CheckoutContractError(`${field} is invalid`)
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new CheckoutContractError(`${field} must be a secure URL`)
  }
  return url
}

export function assertHostedCheckoutUrl(input: {
  provider: PaymentProviderName
  url: unknown
  allowedOrigins: readonly string[]
}) {
  const url = parseHttpsUrl(input.url, "Hosted checkout URL")
  const allowedOrigins = new Set(
    input.allowedOrigins.map((origin) => parseHttpsUrl(origin, "Allowed checkout origin").origin)
  )
  if (!allowedOrigins.has(url.origin)) {
    throw new CheckoutContractError(
      `Hosted checkout URL is not allow-listed for ${input.provider}`
    )
  }
  return url.toString()
}

export function parseCheckoutClientCapabilities(value: unknown): Set<CheckoutClientCapability> {
  if (value === null || value === undefined || value === "") {
    return new Set(["HOSTED_REDIRECT"])
  }
  if (typeof value !== "string" || value.length > 500) {
    throw new CheckoutContractError("Checkout capability header is invalid")
  }
  const capabilities = value
    .split(",")
    .map((entry) => entry.trim().toUpperCase())
    .filter(Boolean)
  const result = new Set<CheckoutClientCapability>()
  for (const capability of capabilities) {
    if (!CHECKOUT_CLIENT_CAPABILITIES.includes(capability as CheckoutClientCapability)) {
      throw new CheckoutContractError(`Unsupported checkout capability: ${capability}`)
    }
    result.add(capability as CheckoutClientCapability)
  }
  result.add("HOSTED_REDIRECT")
  return result
}

export function selectCheckoutPresentation(input: {
  available: CheckoutPresentation
  capabilities: ReadonlySet<CheckoutClientCapability>
}): CheckoutPresentation {
  if (input.available.kind === "HOSTED_REDIRECT") return input.available
  if (
    input.available.kind === "EMBEDDED_WEB" &&
    input.capabilities.has("EMBEDDED_WEB_V1")
  ) {
    return input.available
  }
  if (
    input.available.kind === "NATIVE_STRIPE" &&
    input.capabilities.has("NATIVE_STRIPE_V1")
  ) {
    return input.available
  }
  return input.available.fallback || input.available
}

export function createCheckoutEnvelope(input: CheckoutEnvelope): CheckoutEnvelope {
  if (input.version !== 1) throw new CheckoutContractError("Checkout version is unsupported")
  requiredString(input.checkoutId, "checkoutId", 200)
  if (!CHECKOUT_PURPOSES.includes(input.purpose)) {
    throw new CheckoutContractError("Checkout purpose is unsupported")
  }
  if (input.amount) {
    assertMinorAmount(input.amount.minor)
    normalizePaymentCurrency(input.amount.currency)
  }
  parseHttpsUrl(input.statusUrl, "statusUrl")
  parseHttpsUrl(input.presentUrl, "presentUrl")
  parseHttpsUrl(input.completeUrl, "completeUrl")
  parseHttpsUrl(input.abandonUrl, "abandonUrl")
  if (input.walletHandoffUrl !== undefined) {
    if (input.provider !== "SUMUP") {
      throw new CheckoutContractError("Only SumUp checkouts use the wallet payment address")
    }
    parseHttpsUrl(input.walletHandoffUrl, "walletHandoffUrl")
  }
  if (input.cancelUrl) parseHttpsUrl(input.cancelUrl, "cancelUrl")
  if ((input.status === "SUCCEEDED" || input.status === "FAILED" || input.status === "CANCELED") && input.presentation) {
    throw new CheckoutContractError("Terminal checkout responses cannot request another presentation")
  }
  if (input.status === "REQUIRES_ACTION" && !input.presentation) {
    throw new CheckoutContractError("A checkout requiring action must include a presentation")
  }
  return input
}

type CheckoutAccessAction = "PRESENT" | "STATUS" | "COMPLETE" | "ABANDON"
type CheckoutAccessClaims = {
  version: 1
  checkoutId: string
  purpose: CheckoutPurpose
  action: CheckoutAccessAction
  expiresAt: number
}

function accessSecret(secret: unknown) {
  const normalized = requiredString(secret, "Checkout access secret", 4096)
  if (Buffer.byteLength(normalized, "utf8") < 32) {
    throw new CheckoutContractError("Checkout access secret is too short")
  }
  return normalized
}

function encodeClaims(claims: CheckoutAccessClaims) {
  return Buffer.from(JSON.stringify(claims), "utf8").toString("base64url")
}

function signClaims(encoded: string, secret: string) {
  return createHmac("sha256", secret).update(encoded).digest("base64url")
}

export function createCheckoutAccessToken(input: {
  checkoutId: string
  purpose: CheckoutPurpose
  action: CheckoutAccessAction
  expiresAt: Date
  secret: string
  now?: Date
}) {
  const checkoutId = requiredString(input.checkoutId, "checkoutId", 200)
  if (!CHECKOUT_PURPOSES.includes(input.purpose)) throw new CheckoutContractError("Checkout purpose is unsupported")
  const now = input.now || new Date()
  const expiresAt = Math.floor(input.expiresAt.getTime() / 1000)
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(now.getTime() / 1000)) {
    throw new CheckoutContractError("Checkout access expiry must be in the future")
  }
  if (expiresAt - Math.floor(now.getTime() / 1000) > 7 * 24 * 60 * 60) {
    throw new CheckoutContractError("Checkout access expiry cannot exceed seven days")
  }
  const claims: CheckoutAccessClaims = {
    version: 1,
    checkoutId,
    purpose: input.purpose,
    action: input.action,
    expiresAt,
  }
  const encoded = encodeClaims(claims)
  return `${encoded}.${signClaims(encoded, accessSecret(input.secret))}`
}

export function verifyCheckoutAccessToken(input: {
  token: unknown
  secret: string
  expectedAction: CheckoutAccessAction
  now?: Date
}): CheckoutAccessClaims {
  const token = requiredString(input.token, "Checkout access token", 8192)
  const [encoded, providedSignature, extra] = token.split(".")
  if (!encoded || !providedSignature || extra) throw new CheckoutContractError("Checkout access token is invalid")
  const expectedSignature = signClaims(encoded, accessSecret(input.secret))
  const left = Buffer.from(providedSignature, "utf8")
  const right = Buffer.from(expectedSignature, "utf8")
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new CheckoutContractError("Checkout access token is invalid")
  }

  let claims: unknown
  try {
    claims = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))
  } catch {
    throw new CheckoutContractError("Checkout access token is invalid")
  }
  if (!claims || typeof claims !== "object" || Array.isArray(claims)) {
    throw new CheckoutContractError("Checkout access token is invalid")
  }
  const record = claims as Record<string, unknown>
  if (
    record.version !== 1 ||
    typeof record.checkoutId !== "string" ||
    !CHECKOUT_PURPOSES.includes(record.purpose as CheckoutPurpose) ||
    record.action !== input.expectedAction ||
    !Number.isSafeInteger(record.expiresAt)
  ) {
    throw new CheckoutContractError("Checkout access token is invalid")
  }
  const nowSeconds = Math.floor((input.now || new Date()).getTime() / 1000)
  if ((record.expiresAt as number) <= nowSeconds) {
    throw new CheckoutContractError("Checkout access token has expired")
  }
  return Object.freeze(record) as CheckoutAccessClaims
}
