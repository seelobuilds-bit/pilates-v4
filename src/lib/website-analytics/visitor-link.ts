// Shared by the tracking script (on the studio's site) and the booking pages: how a website
// visitor's id reaches the booking page, so a booking can be credited to the website visit.

export const WEBSITE_VISITOR_PARAM = "cv_vid"
export const WEBSITE_VISITOR_MESSAGE = "current-analytics:visitor"
export const WEBSITE_VISITOR_READY_MESSAGE = "current-analytics:ready"

const VISITOR_KEY_PATTERN = /^[A-Za-z0-9_-]{6,64}$/

export function isWebsiteVisitorKey(value: unknown): value is string {
  return typeof value === "string" && VISITOR_KEY_PATTERN.test(value)
}

/** The visitor id a website link or the booking box handed to the booking page. */
export function readWebsiteVisitorParam(search: URLSearchParams | null | undefined) {
  const value = search?.get(WEBSITE_VISITOR_PARAM)?.trim() || ""
  return isWebsiteVisitorKey(value) ? value : null
}
