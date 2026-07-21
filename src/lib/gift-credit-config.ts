export type GiftCreditConfig = {
  enabled: boolean
  allowSingleCredits: boolean
  allowClassPacks: boolean
  allowPersonalMessage: boolean
  notifyPurchaserOnClaim: boolean
  claimExpiresAfterDays: number | null
}

export const DEFAULT_GIFT_CREDIT_CONFIG: GiftCreditConfig = {
  enabled: false,
  allowSingleCredits: true,
  allowClassPacks: true,
  allowPersonalMessage: true,
  notifyPurchaserOnClaim: true,
  claimExpiresAfterDays: null,
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function optionalClaimDays(value: unknown) {
  if (value === null || value === "" || value === undefined) return null
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 3_650) return null
  return parsed
}

export function parseGiftCreditConfig(value: unknown): GiftCreditConfig {
  const source = asRecord(value)
  return {
    enabled: source.enabled === true,
    allowSingleCredits: source.allowSingleCredits !== false,
    allowClassPacks: source.allowClassPacks !== false,
    allowPersonalMessage: source.allowPersonalMessage !== false,
    notifyPurchaserOnClaim: source.notifyPurchaserOnClaim !== false,
    claimExpiresAfterDays: optionalClaimDays(source.claimExpiresAfterDays),
  }
}

export function sanitizeGiftCreditConfig(value: unknown): GiftCreditConfig {
  return parseGiftCreditConfig(value)
}

export function isGiftableCreditMode(
  config: GiftCreditConfig,
  mode: string
) {
  if (!config.enabled) return false
  if (mode === "single") return config.allowSingleCredits
  if (mode === "pack") return config.allowClassPacks
  return false
}
