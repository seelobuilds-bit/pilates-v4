export const PROVIDER_RECURRING_CONSENT_VERSION = 1 as const

// This text is deliberately versioned and shared by the browser and server.
// Changing it requires a new version so historical consent evidence remains
// meaningful and auditable.
export const PROVIDER_RECURRING_CONSENT_TEXT =
  "I authorise this studio to save my payment method and charge it automatically for future membership or auto-renewal payments until I cancel. I understand that cancelling stops future charges and does not reverse a completed billing period."

export type ProviderRecurringConsentRequest = Readonly<{
  accepted: true
  version: typeof PROVIDER_RECURRING_CONSENT_VERSION
}>

export function isProviderRecurringConsentRequest(
  value: unknown
): value is ProviderRecurringConsentRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    record.accepted === true &&
    record.version === PROVIDER_RECURRING_CONSENT_VERSION
  )
}
