export function buildGiftClaimReturnTo(subdomain: string, token: string) {
  return `/${encodeURIComponent(subdomain)}/gift/claim?token=${encodeURIComponent(token)}`
}

export function normalizeGiftClaimReturnTo(value: unknown, subdomain: string) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return null

  try {
    const url = new URL(value, "https://gift-claim.local")
    const expectedPath = `/${encodeURIComponent(subdomain)}/gift/claim`
    const token = url.searchParams.get("token") || ""
    if (url.origin !== "https://gift-claim.local" || url.pathname !== expectedPath) return null
    if (token.length < 32 || token.length > 100) return null
    return buildGiftClaimReturnTo(subdomain, token)
  } catch {
    return null
  }
}

// Special offer links (/{subdomain}/offer/{token}) also send members through "Forgot password"
// and back, so customers who never set a password can still use an offer.
export function buildSpecialOfferReturnTo(subdomain: string, linkToken: string) {
  return `/${encodeURIComponent(subdomain)}/offer/${encodeURIComponent(linkToken)}`
}

export function normalizeSpecialOfferReturnTo(value: unknown, subdomain: string) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return null
  try {
    const url = new URL(value, "https://offer-return.local")
    if (url.origin !== "https://offer-return.local") return null
    const match = url.pathname.match(/^\/([^/]+)\/offer\/([A-Za-z0-9_-]{16,64})$/)
    if (!match || match[1] !== encodeURIComponent(subdomain)) return null
    return buildSpecialOfferReturnTo(subdomain, match[2])
  } catch {
    return null
  }
}

// Vault video links in emails (/{subdomain}/vault/watch/{videoId}) need a member login too, and
// most members have never set a password (26 Oct 2026), so they come back to the video afterwards.
export function buildVaultVideoReturnTo(subdomain: string, videoId: string) {
  return `/${encodeURIComponent(subdomain)}/vault/watch/${encodeURIComponent(videoId)}`
}

export function normalizeVaultVideoReturnTo(value: unknown, subdomain: string) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return null
  try {
    const url = new URL(value, "https://vault-return.local")
    if (url.origin !== "https://vault-return.local") return null
    const match = url.pathname.match(/^\/([^/]+)\/vault\/watch\/([A-Za-z0-9_-]{8,64})$/)
    if (!match || match[1] !== encodeURIComponent(subdomain)) return null
    return buildVaultVideoReturnTo(subdomain, match[2])
  } catch {
    return null
  }
}

// A class or event booking link (/{subdomain}/book?classSessionId=...&link=..., or the same on the
// website box /{subdomain}/embed) sends members who never set a password (every imported member)
// through "set a password" and back to that class's checkout, not to their account page (29 Nov 2026).
const CLASS_SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/
const CLASS_LINK_CODE_PATTERN = /^[A-Za-z0-9_-]{32}$/

export function buildClassLinkReturnTo(
  subdomain: string,
  input: { classSessionId: string; linkCode?: string | null; embed?: boolean; fromEvents?: boolean }
) {
  const params = new URLSearchParams({ classSessionId: input.classSessionId })
  if (input.linkCode && CLASS_LINK_CODE_PATTERN.test(input.linkCode)) params.set("link", input.linkCode)
  if (input.embed && input.fromEvents) params.set("from", "events")
  return `/${encodeURIComponent(subdomain)}/${input.embed ? "embed" : "book"}?${params.toString()}`
}

export function normalizeClassLinkReturnTo(value: unknown, subdomain: string) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return null
  try {
    const url = new URL(value, "https://class-link-return.local")
    if (url.origin !== "https://class-link-return.local") return null
    const match = url.pathname.match(/^\/([^/]+)\/(book|embed)$/)
    if (!match || match[1] !== encodeURIComponent(subdomain)) return null
    const classSessionId = url.searchParams.get("classSessionId") || ""
    if (!CLASS_SESSION_ID_PATTERN.test(classSessionId)) return null
    return buildClassLinkReturnTo(subdomain, {
      classSessionId,
      linkCode: url.searchParams.get("link"),
      embed: match[2] === "embed",
      fromEvents: url.searchParams.get("from") === "events",
    })
  } catch {
    return null
  }
}

/** Adds ?returnTo= (already normalised) to a forgot/reset password address. */
export function withClientAuthReturnTo(url: string, returnTo: string | null | undefined) {
  if (!returnTo) return url
  return `${url}${url.includes("?") ? "&" : "?"}returnTo=${encodeURIComponent(returnTo)}`
}

/** What the member goes back to, for the "Back to ..." wording on the password pages. */
export function clientAuthReturnLabel(returnTo: string | null | undefined) {
  if (!returnTo) return null
  if (returnTo.includes("/offer/")) return "offer"
  if (returnTo.includes("/vault/")) return "video"
  if (/^\/[^/]+\/(book|embed)\?/.test(returnTo)) return "booking"
  return "gift"
}

/** Where a member may be sent after setting a password: a gift claim, a special offer, a vault video or a class booking link, never anywhere else. */
export function normalizeClientAuthReturnTo(value: unknown, subdomain: string) {
  return (
    normalizeGiftClaimReturnTo(value, subdomain) ??
    normalizeSpecialOfferReturnTo(value, subdomain) ??
    normalizeVaultVideoReturnTo(value, subdomain) ??
    normalizeClassLinkReturnTo(value, subdomain)
  )
}
