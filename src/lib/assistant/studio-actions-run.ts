import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { AssistantActionError } from "./actions"
import { STUDIO_ACTION_ROUTE_LOADERS } from "./catalogue/route-loaders.generated"
import { ACTIONS_SWITCH, judgeStep, MONEY_SWITCH, stateOf, studioActionById, type KeptValues, type StepOutcome, type StoredStep, type StoredStudioAction } from "./studio-actions"

// The Approve half of Breeze's actions (see studio-actions.ts for the whole design). Only the
// owner's own click on a card reaches this, through POST /api/studio/assistant/actions/[id].
// Each step is handed to the route handler the dashboard's own button calls, in-process and
// inside the owner's request, so the route checks the owner's session and validates as usual.

function messageFrom(data: unknown, text: string, status: number): string | null {
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>
    for (const key of ["error", "message", "detail"]) {
      if (typeof record[key] === "string" && record[key]) return String(record[key]).slice(0, 300)
    }
  }
  if (status >= 400) return text.trim() ? text.trim().slice(0, 200) : `It was refused (${status}).`
  return null
}

type RouteModule = Record<string, unknown>
type RouteHandler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response> | Response

/** Runs one approved step through the dashboard's own route handler, as the owner. */
async function runStep(step: StoredStep, incoming: NextRequest, actionId: string): Promise<StepOutcome> {
  const entry = studioActionById(step.action)
  const loader = entry ? STUDIO_ACTION_ROUTE_LOADERS[entry.path] : undefined
  if (!entry || !loader || entry.notForBreeze || entry.method !== step.method || entry.path !== step.routePath) {
    return { label: step.label, ok: false, status: 0, message: "This action is no longer available from the chat." }
  }
  const mod = (await loader()) as RouteModule
  const handler = mod[entry.method] as RouteHandler | undefined
  if (typeof handler !== "function") return { label: step.label, ok: false, status: 0, message: "This action is no longer available from the chat." }

  const headers = new Headers()
  for (const name of ["cookie", "user-agent", "x-forwarded-for", "x-real-ip", "accept-language"]) {
    const value = incoming.headers.get(name)
    if (value) headers.set(name, value)
  }
  headers.set("x-current-request-method", entry.method)
  headers.set("x-current-request-path", step.url.split("?")[0])
  headers.set("x-breeze-action", actionId)
  const hasBody = step.body !== null && step.body !== undefined
  if (hasBody) headers.set("content-type", "application/json")
  const request = new NextRequest(new URL(step.url, incoming.nextUrl.origin), {
    method: entry.method,
    headers,
    ...(hasBody ? { body: JSON.stringify(step.body) } : {}),
  })
  try {
    const response = await handler(request, { params: Promise.resolve(step.params) })
    const text = await response.text().catch(() => "")
    let data: unknown = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    const ok = response.status < 400 && !(data && typeof data === "object" && (data as { ok?: unknown }).ok === false)
    return { label: step.label, ok, status: response.status, message: ok ? null : messageFrom(data, text, response.status) }
  } catch (error) {
    console.error("[assistant] approved step failed", step.action, error instanceof Error ? `${error.name}: ${error.message}` : "unknown")
    return { label: step.label, ok: false, status: 500, message: "Something went wrong doing this one." }
  }
}

/**
 * The owner pressed Approve on a card. Runs each step, in order, through the dashboard's own
 * routes inside this (the owner's) request. Only one press can run it.
 */
export async function approveStudioAction(owner: { studioId: string; userId: string }, actionId: string, incoming: NextRequest, options: { moneyConfirmed: boolean }) {
  const action = await db.studioAssistantAction.findFirst({ where: { id: actionId, studioId: owner.studioId, userId: owner.userId, kind: "studio_action" } })
  if (!action) throw new AssistantActionError("That one can't be found.", 404)
  const stored = action.payload as unknown as StoredStudioAction
  if (action.status !== "PENDING") {
    const outcomes = (action.result as { outcomes?: StepOutcome[] } | null)?.outcomes
    if (outcomes) return { state: stateOf(outcomes), outcomes, page: stored.page }
    throw new AssistantActionError(action.status === "RUNNING" ? "That's already being done. Give it a moment." : "That one has been put aside. Ask Breeze again.", 409)
  }
  if (!Array.isArray(stored?.steps) || stored.steps.length === 0) throw new AssistantActionError("That one can't be used any more. Ask Breeze to prepare it again.", 409)
  if (!(await isStudioFeatureOn(owner.studioId, ACTIONS_SWITCH))) throw new AssistantActionError("Breeze is set to read only for this studio.", 403)
  // Judged again now from the catalogue and each body, never from what was stored.
  const judged = stored.steps.map((step) => {
    const entry = studioActionById(step.action)
    return entry ? judgeStep(entry, step.body) : ({ ok: false, problem: "gone" } as const)
  })
  if (judged.some((result) => !result.ok)) throw new AssistantActionError("That one can't be used any more. Ask Breeze to prepare it again.", 409)
  const movesMoney = judged.some((result) => result.ok && result.risk === "money")
  if (movesMoney) {
    if (!(await isStudioFeatureOn(owner.studioId, MONEY_SWITCH))) throw new AssistantActionError("Refunds and charges from the chat are switched off for this studio. Do it from the page instead.", 403)
    if (!options.moneyConfirmed) throw new AssistantActionError("Tick the box to confirm this moves money first.", 400)
  }

  const claimed = await db.studioAssistantAction.updateMany({ where: { id: action.id, status: "PENDING" }, data: { status: "RUNNING", decidedAt: new Date() } })
  if (claimed.count !== 1) throw new AssistantActionError("That's already being done. Give it a moment.", 409)

  const outcomes: StepOutcome[] = []
  for (const step of stored.steps) {
    outcomes.push(await runStep(step, incoming, action.id))
  }
  const state = stateOf(outcomes)
  await db.studioAssistantAction.update({
    where: { id: action.id },
    data: { status: state === "done" ? "DONE" : state === "partly" ? "PARTLY" : "FAILED", result: JSON.parse(JSON.stringify({ outcomes })) },
  })
  console.info("[assistant] action approved", { studioId: owner.studioId, userId: owner.userId, actionId: action.id, steps: outcomes.length, ok: outcomes.filter((o) => o.ok).length, actions: [...new Set(stored.steps.map((s) => s.action))] })
  return { state, outcomes, page: stored.page }
}


// ---------------------------------------------------------------------------------------------
// Reading a form's current values, so Breeze can change one thing without wiping the rest.
// Many dashboard saves take the WHOLE form (settings, offers, codes, campaigns...): anything left
// out is reset. So before such a change Breeze reads the same address the page reads (its GET,
// in-process, as the owner). Private values (emails, phones, keys, tokens...) are never shown to
// Breeze: each becomes a placeholder like «kept:3», and when Breeze sends the form back the
// server puts the real value back in (keptValues below). Nothing here writes anything.

const PRIVATE_KEY = /(e-?mail|phone|mobile|address|postcode|password|token|secret|api_?key|apikey|stripe|card|iban|birth|signature|webhook)/i
const EMAIL_IN_TEXT = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i
const DENY_READ = /\/(payment-providers|public-api|email-config|stripe|sms-config|social-media\/accounts)(\/|$)/


function maskPrivate(value: unknown, kept: KeptValues, key = ""): unknown {
  if (value === null || value === undefined) return value ?? null
  if (Array.isArray(value)) return value.map((item) => maskPrivate(item, kept, key))
  if (typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) out[childKey] = maskPrivate(child, kept, childKey)
    return out
  }
  // Big blobs (an image stored inline, a long HTML email) are kept the same way: Breeze doesn't
  // need to read them, and they go back unchanged.
  const blob = typeof value === "string" && (value.startsWith("data:") || value.length > 1500)
  if (blob || (PRIVATE_KEY.test(key) && (typeof value === "string" || typeof value === "number")) || (typeof value === "string" && EMAIL_IN_TEXT.test(value))) {
    if (value === "") return value
    const token = `«kept:${kept.size + 1}»`
    kept.set(token, value)
    return token
  }
  return value
}

/**
 * GETs the same address an action saves to, as the signed-in owner (inside the owner's own chat
 * request), with private values masked. For actions whose save takes the whole form.
 */
export async function readCurrentForBreeze(incoming: NextRequest, actionId: string, rawParams: Record<string, string>, query: Record<string, string>, kept: KeptValues, reads?: Map<string, unknown>) {
  const entry = studioActionById(actionId)
  if (!entry) return { ok: false as const, problem: `"${actionId}" isn't an action. Use find_studio_action first.` }
  if (entry.notForBreeze || entry.risk === "connection" || DENY_READ.test(entry.path)) return { ok: false as const, problem: "That one's details stay on its page." }
  const loader = STUDIO_ACTION_ROUTE_LOADERS[entry.path]
  const mod = loader ? ((await loader()) as RouteModule) : null
  const handler = mod?.GET as RouteHandler | undefined
  if (typeof handler !== "function") return { ok: false as const, problem: "That page has nothing to read back at this address. Use query_studio_data for the current values." }
  const params: Record<string, string> = {}
  let path = entry.path
  for (const name of entry.path.match(/\[([^\]]+)\]/g) ?? []) {
    const key = name.slice(1, -1).replace(/^\.\.\./, "")
    const value = rawParams[key]
    if (!value || !/^[A-Za-z0-9_:.-]{1,120}$/.test(value)) return { ok: false as const, problem: `It needs params.${key}, the real id.` }
    params[key] = value
    path = path.replace(name, encodeURIComponent(value))
  }
  const search = new URLSearchParams(Object.entries(query).filter(([key, value]) => /^[A-Za-z0-9_]{1,40}$/.test(key) && value.length < 200)).toString()
  const headers = new Headers()
  for (const name of ["cookie", "user-agent", "accept-language"]) {
    const value = incoming.headers.get(name)
    if (value) headers.set(name, value)
  }
  headers.set("x-breeze-read", entry.id)
  const request = new NextRequest(new URL(search ? `${path}?${search}` : path, incoming.nextUrl.origin), { method: "GET", headers })
  const response = await handler(request, { params: Promise.resolve(params) })
  const text = await response.text().catch(() => "")
  if (response.status >= 400) return { ok: false as const, problem: `The page refused that read (${response.status}).` }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false as const, problem: "That page doesn't give back data Breeze can read." }
  }
  const json = JSON.stringify(maskPrivate(data, kept))
  if (json.length > 80_000) return { ok: false as const, problem: "That's too much to read back in one go. Use query_studio_data for the parts you need." }
  // The unmasked form stays on the server, so the card can show only what changes.
  reads?.set(entry.id, data)
  return { ok: true as const, json }
}
