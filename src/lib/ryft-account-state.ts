export type RyftCapabilityStatus = "NotRequested" | "Pending" | "Disabled" | "Enabled" | string

export type RyftAccountSnapshot = {
  id: string
  email?: string | null
  entityType?: "Business" | "Individual" | string | null
  business?: { name?: string | null; registeredAddress?: { country?: string | null } | null } | null
  individual?: {
    firstName?: string | null
    lastName?: string | null
    address?: { country?: string | null } | null
  } | null
  verification?: { status?: string | null } | null
  capabilities?: Record<string, { status?: RyftCapabilityStatus; requested?: boolean } | undefined> | null
  metadata?: Record<string, unknown> | null
}

export type RyftLocalAccountStatus =
  | "PENDING"
  | "ACTION_REQUIRED"
  | "ACTIVE"
  | "RESTRICTED"
  | "DISABLED"

function hasCapabilityStatus(account: RyftAccountSnapshot, status: RyftCapabilityStatus) {
  return ["visaPayments", "mastercardPayments", "amexPayments"].some(
    (name) => account.capabilities?.[name]?.status === status,
  )
}

export function getRyftBusinessName(account: RyftAccountSnapshot) {
  const businessName = account.business?.name?.trim()
  if (businessName) return businessName

  const individualName = [account.individual?.firstName, account.individual?.lastName]
    .filter((part): part is string => typeof part === "string" && Boolean(part.trim()))
    .join(" ")
    .trim()
  return individualName || null
}

export function getRyftAccountCountry(account: RyftAccountSnapshot) {
  const country = account.business?.registeredAddress?.country || account.individual?.address?.country
  return typeof country === "string" && country.trim() ? country.trim().toUpperCase() : null
}

export function deriveRyftAccountState(
  account: RyftAccountSnapshot,
  options: { hasValidPayoutMethod?: boolean; disabled?: boolean } = {},
) {
  const verificationStatus = account.verification?.status || null
  const chargesEnabled = hasCapabilityStatus(account, "Enabled")
  const hasDisabledCapability = hasCapabilityStatus(account, "Disabled")
  const detailsSubmitted = Boolean(account.entityType)
  const verificationComplete = verificationStatus === "Verified" || verificationStatus === "NotRequired"
  const payoutsEnabled = verificationComplete && options.hasValidPayoutMethod === true

  let status: RyftLocalAccountStatus
  if (options.disabled) status = "DISABLED"
  else if (verificationStatus === "Required") status = "ACTION_REQUIRED"
  else if (verificationComplete && chargesEnabled) status = "ACTIVE"
  else if (hasDisabledCapability || (verificationComplete && !chargesEnabled)) status = "RESTRICTED"
  else status = "PENDING"

  return {
    status,
    chargesEnabled,
    payoutsEnabled,
    detailsSubmitted,
    onboardingComplete: verificationComplete && chargesEnabled && payoutsEnabled,
    capabilities: account.capabilities || {},
    verificationStatus,
  }
}

export function isValidRyftAccountId(value: string) {
  return /^ac_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}
