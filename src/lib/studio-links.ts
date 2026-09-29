const DEFAULT_APP_BASE_URL = "https://www.thecurrent.app"

/**
 * Clean a configured web address: trims spaces and line breaks (including a
 * typed "\n"), adds https:// when the scheme is missing, drops trailing
 * slashes, query and hash. Returns null for anything that isn't http(s).
 */
export function cleanAppBaseUrl(value: string | null | undefined) {
  const trimmed = value
    ?.trim()
    .replace(/(?:\\[nr])+$/, "")
    .trim()
  if (!trimmed) return null

  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
    if (url.protocol !== "https:" && url.protocol !== "http:") return null
    url.pathname = url.pathname.replace(/\/+$/, "")
    url.search = ""
    url.hash = ""
    return url.toString().replace(/\/+$/, "")
  } catch {
    return null
  }
}

/** The app's own web address for links, callbacks and emails. Always build app links from this. */
export function getAppBaseUrl(requestOrigin?: string | null) {
  return (
    cleanAppBaseUrl(process.env.NEXTAUTH_URL) ||
    cleanAppBaseUrl(process.env.NEXT_PUBLIC_APP_URL) ||
    cleanAppBaseUrl(process.env.APP_BASE_URL) ||
    cleanAppBaseUrl(requestOrigin) ||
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
