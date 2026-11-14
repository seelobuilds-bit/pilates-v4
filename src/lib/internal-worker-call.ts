// The 5-minute cron routes do their work by calling a worker route over HTTP:
// /api/cron/automations -> /api/internal/automations/run (membership renewals,
// automatic receipts, lapsed memberships, renewal set-up repair) and
// /api/cron/campaigns -> /api/internal/campaigns/run (scheduled campaigns).
//
// 14 Nov 2026: both called `request.nextUrl.origin`. For a Vercel cron that is
// the deployment's own *.vercel.app address, and since Vercel sign-in
// ("Standard Protection") went on for those addresses on 11 Nov, every call was
// redirected to Vercel's sign-in page. fetch followed the redirect, the page was
// not JSON, and the cron still answered 200, so for three days no membership
// renewed and no automatic receipt was sent, with nothing in the logs.
//
// Now the call goes to the public address (AUTOMATION_BASE_URL, the same one the
// per-job QStash dispatch already uses; then the production domain on
// production), never follows a redirect, and anything that is not the worker's
// own JSON answer is a failure, so the cron reports an error instead of a quiet
// 200. Only when neither address is set (staging, a local copy) does it fall
// back to the request's own address, with Vercel's automation bypass header.

type RuntimeEnvironment = Record<string, string | undefined>

export type InternalWorkerTarget = {
  baseUrl: string
  /** True when the call goes back to the request's own address (staging, local). */
  usesRequestOrigin: boolean
}

function cleanBaseUrl(value: string | null | undefined) {
  const trimmed = value?.trim()
  if (!trimmed) return null
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    new URL(withScheme)
  } catch {
    return null
  }
  return withScheme.replace(/\/+$/, "")
}

export function internalWorkerTarget(
  requestOrigin: string,
  env: RuntimeEnvironment = process.env
): InternalWorkerTarget {
  const configured = cleanBaseUrl(env.AUTOMATION_BASE_URL)
  if (configured) return { baseUrl: configured, usesRequestOrigin: false }

  // Vercel's production domain is only used by production itself, so a
  // staging or preview cron can never reach the live worker.
  const productionDomain =
    env.VERCEL_ENV === "production" ? cleanBaseUrl(env.VERCEL_PROJECT_PRODUCTION_URL) : null
  if (productionDomain) return { baseUrl: productionDomain, usesRequestOrigin: false }

  return { baseUrl: cleanBaseUrl(requestOrigin) || requestOrigin, usesRequestOrigin: true }
}

export type InternalWorkerCallResult =
  | { ok: true; status: number; payload: Record<string, unknown> }
  | { ok: false; status: number; error: string }

export async function callInternalWorker(input: {
  requestOrigin: string
  path: string
  workerSecret: string
  body?: unknown
  env?: RuntimeEnvironment
  fetchImpl?: typeof fetch
}): Promise<InternalWorkerCallResult> {
  const env = input.env ?? process.env
  const fetchImpl = input.fetchImpl ?? fetch
  const target = internalWorkerTarget(input.requestOrigin, env)
  const bypassSecret = env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim()

  const headers: Record<string, string> = { "x-automation-secret": input.workerSecret }
  if (input.body !== undefined) headers["content-type"] = "application/json"
  if (target.usesRequestOrigin && bypassSecret) {
    headers["x-vercel-protection-bypass"] = bypassSecret
  }

  const url = `${target.baseUrl}${input.path}`
  const response = await fetchImpl(url, {
    method: "POST",
    headers,
    ...(input.body !== undefined ? { body: JSON.stringify(input.body) } : {}),
    cache: "no-store",
    redirect: "manual",
  })

  if (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  ) {
    let redirectedTo = "another page"
    try {
      const location = response.headers.get("location")
      if (location) redirectedTo = new URL(location, url).host
    } catch {
      // keep the generic wording
    }
    return {
      ok: false,
      status: 502,
      error: `The worker call to ${new URL(url).host} was redirected to ${redirectedTo}; the worker did not run`,
    }
  }

  const payload: unknown = await response.json().catch(() => null)
  const record =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : null

  if (!response.ok) {
    const error = typeof record?.error === "string" ? record.error : `Worker answered ${response.status}`
    return { ok: false, status: response.status, error }
  }
  if (!record) {
    return {
      ok: false,
      status: 502,
      error: `The worker at ${new URL(url).host} did not send its result; it may not have run`,
    }
  }
  return { ok: true, status: response.status, payload: record }
}
