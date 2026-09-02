import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"

export const PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION = 1 as const

// Customer-present reuse is deliberately separate from membership authority.
// This consent never permits Current or a studio to charge the method without
// the customer actively choosing it during checkout.
export const PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT =
  "Save this payment method with this studio for faster future purchases. I will still choose and confirm it at checkout, and this does not authorise automatic membership or other unattended charges."

export type ProviderCustomerSavedMethodConsentRequest = Readonly<{
  accepted: true
  version: typeof PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION
}>

export function isProviderCustomerSavedMethodConsentRequest(
  value: unknown
): value is ProviderCustomerSavedMethodConsentRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    record.accepted === true &&
    record.version === PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION
  )
}

export function providerCustomerSavedMethodTermsHash() {
  return createHash("sha256")
    .update(PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT, "utf8")
    .digest("hex")
}

function secureTermsUrl(baseUrl: string) {
  const url = new URL("/terms-of-service", baseUrl)
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Saved-payment-method terms are not configured securely")
  }
  return url.toString()
}

export function createProviderCustomerSavedMethodConsentEvidence(input: {
  request: unknown
  checkoutBaseUrl: string
  source:
    | "web_booking"
    | "web_embed"
    | "web_store"
    | "web_vault"
    | "mobile_booking"
    | "membership_arrangement"
  now?: Date
  evidence: Prisma.InputJsonObject
}) {
  if (!isProviderCustomerSavedMethodConsentRequest(input.request)) {
    throw new Error("Accept the save-payment-method option before continuing")
  }
  const consentedAt = input.now || new Date()
  return {
    version: PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
    source: input.source,
    termsTextHash: providerCustomerSavedMethodTermsHash(),
    termsUrl: secureTermsUrl(input.checkoutBaseUrl),
    consentedAt,
    evidence: {
      version: 1,
      authority: "CUSTOMER_INITIATED_ONLY",
      ...input.evidence,
    } satisfies Prisma.InputJsonObject,
  }
}

export function parsePersistedCustomerSavedMethodConsent(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const source = record.source
  if (
    record.version !== PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION ||
    (source !== "web_booking" &&
      source !== "web_embed" &&
      source !== "web_store" &&
      source !== "web_vault" &&
      source !== "mobile_booking" &&
      source !== "membership_arrangement") ||
    record.termsTextHash !== providerCustomerSavedMethodTermsHash() ||
    typeof record.termsUrl !== "string" ||
    typeof record.consentedAt !== "string" ||
    !record.evidence ||
    typeof record.evidence !== "object" ||
    Array.isArray(record.evidence)
  ) {
    return null
  }
  const consentedAt = new Date(record.consentedAt)
  if (Number.isNaN(consentedAt.getTime())) return null
  return {
    version: PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
    source,
    termsTextHash: record.termsTextHash,
    termsUrl: record.termsUrl,
    consentedAt,
    evidence: record.evidence as Prisma.InputJsonObject,
  }
}
