// The Instagram API calls auto stories make (Instagram API with Instagram Login, graph.instagram.com).
// A story is posted in two steps: make a "container" from the picture's address, then publish it
// once Instagram says the container is FINISHED. Meta's rules checked 29 Sep 2026: JPEG only,
// 100 API posts per account per 24 hours, containers checked no more than once a minute for
// five minutes, and no link stickers (they cannot be added through the API).

export type StoryTransportMode = "live" | "log-only"

/** Only the production site posts to Instagram. Every other copy (local, previews, staging) logs instead. */
export function resolveStoryTransportMode(env: Record<string, string | undefined> = process.env): StoryTransportMode {
  const override = env.INSTAGRAM_STORY_TRANSPORT?.trim().toLowerCase()
  if (override === "log") return "log-only"
  if (override === "instagram") return "live"
  return env.VERCEL_ENV === "production" ? "live" : "log-only"
}

function graphBaseUrl(env: Record<string, string | undefined> = process.env) {
  const base = (env.SOCIAL_INSTAGRAM_GRAPH_API_BASE_URL || "https://graph.instagram.com").trim().replace(/\/+$/, "")
  if (/\/v\d+\.\d+$/.test(base)) return base
  return `${base}/${env.SOCIAL_INSTAGRAM_GRAPH_VERSION || "v23.0"}`
}

function graphOrigin(env: Record<string, string | undefined> = process.env) {
  return (env.SOCIAL_INSTAGRAM_GRAPH_API_BASE_URL || "https://graph.instagram.com").trim().replace(/\/+$/, "").replace(/\/v\d+\.\d+$/, "")
}

export type GraphResult<T> = ({ ok: true } & T) | { ok: false; error: string; transient: boolean; tokenInvalid: boolean }

type GraphErrorBody = { error?: { message?: string; code?: number; error_subcode?: number; is_transient?: boolean; error_user_msg?: string } }

// Meta's rate-limit and temporary-failure codes: try again on the next run instead of giving up.
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 368, 613, 9004, 9007])

export function describeGraphFailure(status: number, body: unknown): { error: string; transient: boolean; tokenInvalid: boolean } {
  const detail = (body as GraphErrorBody | null)?.error
  const code = typeof detail?.code === "number" ? detail.code : null
  const message = (detail?.error_user_msg || detail?.message || "").trim()
  const tokenInvalid = code === 190 || status === 401
  const transient = !tokenInvalid && (status >= 500 || status === 429 || detail?.is_transient === true || (code !== null && TRANSIENT_CODES.has(code)))
  if (tokenInvalid) {
    return { error: "Instagram no longer accepts the studio's login. Reconnect Instagram on the Tools & Automation tab.", transient: false, tokenInvalid }
  }
  return { error: message ? `Instagram said: ${message.slice(0, 300)}` : `Instagram did not accept the request (${status}).`, transient, tokenInvalid }
}

async function callGraph<T>(url: string, init: RequestInit): Promise<GraphResult<{ body: T }>> {
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(15000), cache: "no-store" })
  } catch (error) {
    return { ok: false, error: `Could not reach Instagram (${error instanceof Error ? error.message : "network error"}).`, transient: true, tokenInvalid: false }
  }
  const body = (await response.json().catch(() => null)) as T | null
  if (!response.ok || !body) return { ok: false, ...describeGraphFailure(response.status, body) }
  return { ok: true, body }
}

function form(values: Record<string, string>) {
  return { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(values).toString() }
}

export async function createStoryContainer(params: { igUserId: string; accessToken: string; imageUrl: string }) {
  const result = await callGraph<{ id?: string }>(
    `${graphBaseUrl()}/${encodeURIComponent(params.igUserId)}/media`,
    form({ media_type: "STORIES", image_url: params.imageUrl, access_token: params.accessToken })
  )
  if (!result.ok) return result
  if (!result.body.id) return { ok: false as const, error: "Instagram did not return a story container.", transient: true, tokenInvalid: false }
  return { ok: true as const, containerId: String(result.body.id) }
}

export type ContainerStatus = "FINISHED" | "IN_PROGRESS" | "PUBLISHED" | "ERROR" | "EXPIRED" | "UNKNOWN"

export async function getContainerStatus(params: { containerId: string; accessToken: string }) {
  const url = new URL(`${graphBaseUrl()}/${encodeURIComponent(params.containerId)}`)
  url.searchParams.set("fields", "status_code,status")
  const result = await callGraph<{ status_code?: string; status?: string }>(url.toString(), {
    method: "GET",
    headers: { Authorization: `Bearer ${params.accessToken}` },
  })
  if (!result.ok) return result
  const code = String(result.body.status_code || "").toUpperCase()
  const known: ContainerStatus[] = ["FINISHED", "IN_PROGRESS", "PUBLISHED", "ERROR", "EXPIRED"]
  return { ok: true as const, status: (known.find((value) => value === code) || "UNKNOWN") as ContainerStatus, detail: result.body.status || null }
}

export async function publishStoryContainer(params: { igUserId: string; accessToken: string; containerId: string }) {
  const result = await callGraph<{ id?: string }>(
    `${graphBaseUrl()}/${encodeURIComponent(params.igUserId)}/media_publish`,
    form({ creation_id: params.containerId, access_token: params.accessToken })
  )
  if (!result.ok) return result
  return { ok: true as const, mediaId: result.body.id ? String(result.body.id) : null }
}

/** Long-lived Instagram logins last 60 days and can be renewed once they are a day old. */
export async function refreshInstagramToken(accessToken: string) {
  const url = new URL(`${graphOrigin()}/refresh_access_token`)
  url.searchParams.set("grant_type", "ig_refresh_token")
  url.searchParams.set("access_token", accessToken)
  const result = await callGraph<{ access_token?: string; expires_in?: number }>(url.toString(), { method: "GET" })
  if (!result.ok) return result
  if (!result.body.access_token) return { ok: false as const, error: "Instagram did not return a new login.", transient: true, tokenInvalid: false }
  return { ok: true as const, accessToken: result.body.access_token, expiresInSeconds: Number(result.body.expires_in) || 0 }
}

/** Meta only sends replies (and every other DM) for accounts subscribed to the messages field. */
export async function subscribeAccountToMessages(accessToken: string) {
  const result = await callGraph<{ success?: boolean }>(
    `${graphBaseUrl()}/me/subscribed_apps`,
    form({ subscribed_fields: "messages", access_token: accessToken })
  )
  if (!result.ok) return result
  return result.body.success === false
    ? { ok: false as const, error: "Instagram did not turn on replies for this account.", transient: false, tokenInvalid: false }
    : { ok: true as const }
}

/**
 * Asks Meta to stop sending this account's messages to CURRENT. Meta documents the POST above for
 * Instagram Login but not this DELETE (it exists for Facebook Pages), so callers treat it as best-effort.
 */
export async function unsubscribeAccountFromMessages(accessToken: string) {
  const url = new URL(`${graphBaseUrl()}/me/subscribed_apps`)
  url.searchParams.set("access_token", accessToken)
  return callGraph<{ success?: boolean }>(url.toString(), { method: "DELETE" })
}
