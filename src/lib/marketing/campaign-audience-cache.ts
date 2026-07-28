export const CAMPAIGN_AUDIENCE_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000

const CAMPAIGN_AUDIENCE_CACHE_PREFIX = "current:campaign-audience:v2"
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000

export type CampaignAudienceCacheStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export type CampaignAudienceCacheScope = {
  studioId: string
  campaignId: string
  campaignUpdatedAt: string
}

export type CachedCampaignAudiencePreview = {
  studioId: string
  campaignId: string
  eligibleRecipients: number
  excludedRecipients: number
  matchedRecipients: number
  checkedAt: string
  campaignUpdatedAt: string
}

function browserStorage() {
  if (typeof window === "undefined") return null

  try {
    return window.localStorage
  } catch {
    return null
  }
}

function cacheKey(studioId: string, campaignId: string) {
  return `${CAMPAIGN_AUDIENCE_CACHE_PREFIX}:${encodeURIComponent(studioId)}:${encodeURIComponent(campaignId)}`
}

function removeInvalidEntry(storage: CampaignAudienceCacheStorage, key: string) {
  try {
    storage.removeItem(key)
  } catch {
    // Browser storage can be unavailable or blocked. The live preview still works.
  }
}

export function readCachedCampaignAudiencePreview(
  scope: CampaignAudienceCacheScope,
  storage: CampaignAudienceCacheStorage | null | undefined = undefined,
  now = Date.now()
): CachedCampaignAudiencePreview | null {
  const targetStorage = storage === undefined ? browserStorage() : storage
  if (!targetStorage) return null

  const key = cacheKey(scope.studioId, scope.campaignId)

  try {
    const raw = targetStorage.getItem(key)
    if (!raw) return null

    const parsed = JSON.parse(raw) as Partial<CachedCampaignAudiencePreview> | null
    const checkedAt = typeof parsed?.checkedAt === "string" ? Date.parse(parsed.checkedAt) : Number.NaN
    const valid =
      parsed?.studioId === scope.studioId &&
      parsed?.campaignId === scope.campaignId &&
      parsed?.campaignUpdatedAt === scope.campaignUpdatedAt &&
      Number.isSafeInteger(parsed?.eligibleRecipients) &&
      (parsed?.eligibleRecipients ?? -1) >= 0 &&
      Number.isSafeInteger(parsed?.excludedRecipients) &&
      (parsed?.excludedRecipients ?? -1) >= 0 &&
      Number.isSafeInteger(parsed?.matchedRecipients) &&
      parsed?.matchedRecipients === (parsed?.eligibleRecipients ?? 0) + (parsed?.excludedRecipients ?? 0) &&
      Number.isFinite(checkedAt) &&
      checkedAt <= now + MAX_CLOCK_SKEW_MS &&
      now - checkedAt <= CAMPAIGN_AUDIENCE_CACHE_MAX_AGE_MS

    if (!valid) {
      removeInvalidEntry(targetStorage, key)
      return null
    }

    return parsed as CachedCampaignAudiencePreview
  } catch {
    removeInvalidEntry(targetStorage, key)
    return null
  }
}

export function writeCachedCampaignAudiencePreview(
  studioId: string,
  preview: Omit<CachedCampaignAudiencePreview, "studioId">,
  storage: CampaignAudienceCacheStorage | null | undefined = undefined
) {
  const targetStorage = storage === undefined ? browserStorage() : storage
  if (!targetStorage) return false

  const checkedAt = Date.parse(preview.checkedAt)
  if (
    !studioId ||
    !preview.campaignId ||
    !preview.campaignUpdatedAt ||
    !Number.isSafeInteger(preview.eligibleRecipients) ||
    preview.eligibleRecipients < 0 ||
    !Number.isSafeInteger(preview.excludedRecipients) ||
    preview.excludedRecipients < 0 ||
    !Number.isSafeInteger(preview.matchedRecipients) ||
    preview.matchedRecipients !== preview.eligibleRecipients + preview.excludedRecipients ||
    !Number.isFinite(checkedAt)
  ) {
    return false
  }

  try {
    targetStorage.setItem(
      cacheKey(studioId, preview.campaignId),
      JSON.stringify({ studioId, ...preview } satisfies CachedCampaignAudiencePreview)
    )
    return true
  } catch {
    return false
  }
}

export function removeCachedCampaignAudiencePreview(
  studioId: string,
  campaignId: string,
  storage: CampaignAudienceCacheStorage | null | undefined = undefined
) {
  const targetStorage = storage === undefined ? browserStorage() : storage
  if (!targetStorage) return

  removeInvalidEntry(targetStorage, cacheKey(studioId, campaignId))
}
