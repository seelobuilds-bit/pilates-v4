"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"

type CachedApiResponse = {
  body: string
  headers: [string, string][]
  status: number
  statusText: string
  expiresAt: number
  staleUntil: number
}

const CACHE_TTL_MS = 60_000
const STALE_WHILE_REVALIDATE_MS = 10 * 60_000
const MAX_CACHE_ENTRIES = 150
const CACHEABLE_API_PREFIXES = [
  "/api/studio/",
  "/api/time-off/",
  "/api/leaderboards",
  "/api/class-flows",
  "/api/vault/",
  "/api/social-media/",
]

const cache = new Map<string, CachedApiResponse>()
const pending = new Map<string, Promise<Response>>()
let originalFetch: typeof window.fetch | null = null
let installed = false

declare global {
  interface Window {
    __currentPrefetchApi?: (urls: string[]) => void
  }
}

function responseFromCache(entry: CachedApiResponse) {
  return new Response(entry.body, {
    status: entry.status,
    statusText: entry.statusText,
    headers: new Headers(entry.headers),
  })
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit) {
  if (init?.method) return init.method.toUpperCase()
  if (input instanceof Request) return input.method.toUpperCase()
  return "GET"
}

function requestHeaders(input: RequestInfo | URL, init?: RequestInit) {
  const headers = new Headers(input instanceof Request ? input.headers : undefined)
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => headers.set(key, value))
  }
  return headers
}

function cacheKeyFor(input: RequestInfo | URL, init?: RequestInit) {
  if (typeof window === "undefined") return null
  if (requestMethod(input, init) !== "GET") return null
  if (init?.cache === "no-store" || init?.cache === "reload") return null

  const headers = requestHeaders(input, init)
  if (headers.has("x-force-refresh")) return null

  const rawUrl = input instanceof Request ? input.url : String(input)
  const url = new URL(rawUrl, window.location.origin)
  if (url.origin !== window.location.origin) return null
  if (!CACHEABLE_API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return null

  return `${url.pathname}${url.search}`
}

function pruneCache() {
  const now = Date.now()
  for (const [key, entry] of cache.entries()) {
    if (entry.staleUntil <= now) cache.delete(key)
  }

  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value
    if (!oldestKey) return
    cache.delete(oldestKey)
  }
}

function invalidateApiCache(input: RequestInfo | URL) {
  const rawUrl = input instanceof Request ? input.url : String(input)
  const url = new URL(rawUrl, window.location.origin)
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return
  cache.clear()
  pending.clear()
}

async function cacheNetworkResponse(key: string, response: Response) {
  const contentType = response.headers.get("content-type") || ""
  if (!response.ok || !contentType.includes("application/json")) return response

  const body = await response.text()
  pruneCache()
  cache.set(key, {
    body,
    headers: Array.from(response.headers.entries()),
    status: response.status,
    statusText: response.statusText,
    expiresAt: Date.now() + CACHE_TTL_MS,
    staleUntil: Date.now() + CACHE_TTL_MS + STALE_WHILE_REVALIDATE_MS,
  })
  return responseFromCache(cache.get(key)!)
}

function refreshInBackground(key: string, input: RequestInfo | URL, init?: RequestInit) {
  if (!originalFetch || pending.has(key)) return
  const promise = originalFetch(input, init)
    .then((response) => cacheNetworkResponse(key, response))
    .finally(() => pending.delete(key))
  pending.set(key, promise)
}

export function prefetchDashboardApi(urls: string[]) {
  if (typeof window === "undefined") return
  window.__currentPrefetchApi?.(urls)
}

export function DashboardApiCache() {
  const pathname = usePathname()

  useEffect(() => {
    if (installed || typeof window === "undefined") return
    originalFetch = window.fetch.bind(window)
    installed = true

    window.fetch = async (input, init) => {
      const method = requestMethod(input, init)
      if (method !== "GET") {
        invalidateApiCache(input)
        return originalFetch!(input, init)
      }

      const key = cacheKeyFor(input, init)
      if (!key) return originalFetch!(input, init)

      const now = Date.now()
      const cached = cache.get(key)
      if (cached && cached.expiresAt > now) return responseFromCache(cached)
      if (cached && cached.staleUntil > now) {
        refreshInBackground(key, input, init)
        return responseFromCache(cached)
      }

      const inFlight = pending.get(key)
      if (inFlight) return inFlight.then((response) => response.clone())

      const promise = originalFetch!(input, init)
        .then((response) => cacheNetworkResponse(key, response))
        .finally(() => pending.delete(key))
      pending.set(key, promise)
      return promise.then((response) => response.clone())
    }

    window.__currentPrefetchApi = (urls: string[]) => {
      urls.forEach((url) => {
        void window.fetch(url).catch(() => {
          // Prefetch is opportunistic.
        })
      })
    }
  }, [])

  useEffect(() => {
    if (!pathname?.startsWith("/studio")) return
    pruneCache()
  }, [pathname])

  return null
}
