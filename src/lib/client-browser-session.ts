export function clientTokenStorageKey(subdomain: string) {
  return `embed_client_token:${subdomain}`
}

export function readStoredClientToken(subdomain: string) {
  if (typeof window === "undefined") return null
  return window.localStorage.getItem(clientTokenStorageKey(subdomain))
}

export function storeClientToken(subdomain: string, token: string) {
  if (typeof window === "undefined") return
  window.localStorage.setItem(clientTokenStorageKey(subdomain), token)
}

export function clearStoredClientToken(subdomain: string) {
  if (typeof window === "undefined") return
  window.localStorage.removeItem(clientTokenStorageKey(subdomain))
}

export function storedClientAuthHeaders(subdomain: string): Record<string, string> {
  const token = readStoredClientToken(subdomain)
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export async function fetchFreshClientProfile(subdomain: string, token?: string | null) {
  const activeToken = token || readStoredClientToken(subdomain)
  return fetch(`/api/booking/${subdomain}/me`, {
    headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : {},
    cache: "no-store",
  })
}

export async function clearExpiredClientSession(subdomain: string) {
  clearStoredClientToken(subdomain)
  await fetch(`/api/booking/${subdomain}/logout`, {
    method: "POST",
    cache: "no-store",
  }).catch(() => undefined)
}
