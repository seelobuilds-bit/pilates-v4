const DEFAULT_APP_BASE_URL = "https://www.thecurrent.app"

function normalizeBaseUrl(value: string | null | undefined) {
  const trimmed = value?.trim()
  if (!trimmed) return null

  try {
    const url = new URL(trimmed)
    url.pathname = url.pathname.replace(/\/+$/, "")
    url.search = ""
    url.hash = ""
    return url.toString().replace(/\/+$/, "")
  } catch {
    return null
  }
}

export function getAppBaseUrl(requestOrigin?: string | null) {
  return (
    normalizeBaseUrl(process.env.NEXTAUTH_URL) ||
    normalizeBaseUrl(process.env.NEXT_PUBLIC_APP_URL) ||
    normalizeBaseUrl(process.env.APP_BASE_URL) ||
    normalizeBaseUrl(requestOrigin) ||
    DEFAULT_APP_BASE_URL
  )
}

export function buildStudioUrl(args: {
  subdomain: string
  path?: string
  requestOrigin?: string | null
  searchParams?: Record<string, string | number | boolean | null | undefined>
}) {
  const baseUrl = getAppBaseUrl(args.requestOrigin)
  const path = args.path?.startsWith("/") ? args.path : `/${args.path || ""}`
  const url = new URL(`${baseUrl}/${encodeURIComponent(args.subdomain)}${path}`)

  for (const [key, value] of Object.entries(args.searchParams || {})) {
    if (value === null || value === undefined) continue
    url.searchParams.set(key, String(value))
  }

  return url.toString()
}

export function buildWaitlistClaimUrl(args: {
  subdomain: string
  waitlistId: string
  requestOrigin?: string | null
}) {
  return buildStudioUrl({
    subdomain: args.subdomain,
    path: "/book",
    requestOrigin: args.requestOrigin,
    searchParams: { claim: args.waitlistId },
  })
}

export function buildStudioAccountUrl(args: { subdomain: string; requestOrigin?: string | null }) {
  return buildStudioUrl({
    subdomain: args.subdomain,
    path: "/account",
    requestOrigin: args.requestOrigin,
  })
}
