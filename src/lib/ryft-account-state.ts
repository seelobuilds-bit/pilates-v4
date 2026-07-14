export type RyftCapabilityStatus = "NotRequested" | "Pending" | "Disabled" | "Enabled" | string
export type RyftAccountOnboardingFlow = "Hosted" | "NonHosted"

export type RyftAccountActionRequired = {
  action?: string | null
  description?: string | null
}

export type RyftPayoutMethodReadinessEvidence = {
  providerPayoutMethodId: string
  currency: string
  hasValidPayoutMethod: boolean
  providerEventId: string
  providerEventType: string
  providerCreatedTimestamp: number
}

export type RyftAccountSnapshot = {
  id: string
  type?: "Main" | "Sub" | string | null
  onboardingFlow?: RyftAccountOnboardingFlow | string | null
  actionsRequired?: RyftAccountActionRequired[] | null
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

export function clearRyftPayoutMethodReadinessMetadata(metadata: unknown) {
  const next = isRecord(metadata) ? { ...metadata } : {}
  delete next.payoutMethodReadiness
  return next
}

export function readRyftPayoutMethodReadinessEvidence(
  metadata: unknown,
  accountCurrency: string,
): RyftPayoutMethodReadinessEvidence | null {
  if (!isRecord(metadata) || !isRecord(metadata.payoutMethodReadiness)) return null
  const evidence = metadata.payoutMethodReadiness
  if (
    typeof evidence.providerPayoutMethodId !== "string" ||
    typeof evidence.currency !== "string" ||
    typeof evidence.hasValidPayoutMethod !== "boolean" ||
    typeof evidence.providerEventId !== "string" ||
    typeof evidence.providerEventType !== "string" ||
    typeof evidence.providerCreatedTimestamp !== "number" ||
    !Number.isSafeInteger(evidence.providerCreatedTimestamp) ||
    evidence.currency.trim().toLowerCase() !== accountCurrency.trim().toLowerCase()
  ) {
    return null
  }
  return evidence as RyftPayoutMethodReadinessEvidence
}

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

export function resolveRyftAccountOnboardingFlow(
  account: Pick<RyftAccountSnapshot, "onboardingFlow">,
  fallback: unknown = null,
): RyftAccountOnboardingFlow | null {
  const values = [account.onboardingFlow, fallback]
  // If either source identifies a Hosted account, fail closed against Main
  // Account payout-method APIs even if stale local metadata disagrees.
  if (values.includes("Hosted")) return "Hosted"
  if (values.includes("NonHosted")) return "NonHosted"
  return null
}

export function canListRyftAccountPayoutMethods(
  account: Pick<RyftAccountSnapshot, "onboardingFlow">,
  fallback: unknown = null,
) {
  return resolveRyftAccountOnboardingFlow(account, fallback) === "NonHosted"
}

export function hasRyftPayoutDetailsRequired(
  account: Pick<RyftAccountSnapshot, "actionsRequired">,
) {
  return Array.isArray(account.actionsRequired) && account.actionsRequired.some(
    (required) => required?.action === "PayoutDetailsRequired",
  )
}

export function resolveRyftHostedPayoutReadiness(
  account: Pick<RyftAccountSnapshot, "actionsRequired">,
  input: { evidence?: boolean; current: boolean },
) {
  if (hasRyftPayoutDetailsRequired(account)) return false
  return input.evidence ?? input.current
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
    onboardingComplete:
      detailsSubmitted && verificationComplete && chargesEnabled && payoutsEnabled,
    capabilities: account.capabilities || {},
    verificationStatus,
  }
}

export function isValidRyftAccountId(value: string) {
  return /^ac_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}
