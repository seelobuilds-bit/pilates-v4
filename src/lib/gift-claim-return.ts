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
