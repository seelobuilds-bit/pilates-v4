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

/** Where a member may be sent after setting a password: a gift claim, a special offer or a vault video, never anywhere else. */
export function normalizeClientAuthReturnTo(value: unknown, subdomain: string) {
  return (
    normalizeGiftClaimReturnTo(value, subdomain) ??
    normalizeSpecialOfferReturnTo(value, subdomain) ??
    normalizeVaultVideoReturnTo(value, subdomain)
  )
}
