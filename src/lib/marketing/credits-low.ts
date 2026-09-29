// "Class pack running low": an automatic email when someone's credits drop to the studio's
// threshold after booking with a class pack. Pure, shared by the builder, the API and the worker.

export const CREDITS_LOW_DEFAULT_THRESHOLD = 1
export const CREDITS_LOW_MAX_THRESHOLD = 20

/** Whole number from 0 to 20; blank or unusable means the default of 1. */
export function normalizeCreditsLowThreshold(value: unknown) {
  if (value === null || value === undefined || value === "") return CREDITS_LOW_DEFAULT_THRESHOLD
  const parsed = typeof value === "number" ? value : Number(String(value).trim())
  if (!Number.isFinite(parsed) || parsed < 0) return CREDITS_LOW_DEFAULT_THRESHOLD
  return Math.min(CREDITS_LOW_MAX_THRESHOLD, Math.floor(parsed))
}

/** Sent when the credits they have left (from everything they own) are at or below the threshold. */
export function isCreditsLow(creditsLeft: number | null | undefined, threshold: unknown) {
  return typeof creditsLeft === "number" && Number.isFinite(creditsLeft) && creditsLeft <= normalizeCreditsLowThreshold(threshold)
}

/** "1 credit", "0 credits" */
export function describeCreditsLeft(creditsLeft: number) {
  return `${creditsLeft} ${creditsLeft === 1 ? "credit" : "credits"}`
}
