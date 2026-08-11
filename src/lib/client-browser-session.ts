import {
  getBrowserLocalStorage,
  readStorageValue,
  removeStorageValue,
  writeStorageValue,
} from "@/lib/browser-storage"

export function clientTokenStorageKey(subdomain: string) {
  return `embed_client_token:${subdomain}`
}

export function readStoredClientToken(subdomain: string) {
  return readStorageValue(getBrowserLocalStorage(), clientTokenStorageKey(subdomain))
}

export function storeClientToken(subdomain: string, token: string) {
  const storage = getBrowserLocalStorage()
  const key = clientTokenStorageKey(subdomain)
  if (writeStorageValue(storage, key, token)) return true

  // A stale bearer token must not override the fresh HTTP-only session cookie
  // when the browser is too full to persist the replacement token.
  removeStorageValue(storage, key)
  return false
}

export function clearStoredClientToken(subdomain: string) {
  return removeStorageValue(getBrowserLocalStorage(), clientTokenStorageKey(subdomain))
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
