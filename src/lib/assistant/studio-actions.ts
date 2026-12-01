import { z } from "zod"
import { STUDIO_ACTIONS, type StudioActionEntry, type StudioActionRisk } from "./catalogue/actions"

// Breeze can do anything the owner can do in the dashboard, in two halves that never meet:
//
//   1. PROPOSE (inside the chat, from the model). Breeze picks entries from the catalogue of
//      owner actions (catalogue/actions.ts) and fills in their inputs. This file checks them
//      and stores one StudioAssistantAction row (PENDING), shown as a card. Nothing changes.
//
//   2. APPROVE (the owner's own signed-in click on the card, a separate request Breeze cannot
//      make). Each step is handed to the very route handler the dashboard's own button calls,
//      in-process, inside the owner's request: the route reads the owner's session itself, so
//      its own sign-in check, studio check, module switches and validation all run exactly as
//      they do for the dashboard. No SQL is written here and no permission is widened.
//
// Things that move money need the studio's money switch AND a second tick on the card.

export const ACTIONS_SWITCH = "staff.ownerAssistantActions" as const
export const MONEY_SWITCH = "staff.ownerAssistantMoney" as const
export const MAX_STEPS = 30
const MAX_BODY_CHARS = 20_000
const PARAM_VALUE = /^[A-Za-z0-9_:.-]{1,120}$/

const RISK_ORDER: StudioActionRisk[] = ["normal", "sends", "destructive", "connection", "money"]

const byId = new Map<string, StudioActionEntry>(STUDIO_ACTIONS.map((entry) => [entry.id, entry]))
const byRoute = new Map<string, StudioActionEntry[]>()
for (const entry of STUDIO_ACTIONS) {
  const key = `${entry.method} ${entry.path}`
  byRoute.set(key, [...(byRoute.get(key) ?? []), entry])
}

/** True when the body carries the fields that pick this action ("*" = present at all). */
export function bodyMatches(body: unknown, match: Record<string, string | boolean>) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false
  const record = body as Record<string, unknown>
  return Object.entries(match).every(([key, want]) => (want === "*" ? record[key] !== undefined : record[key] === want))
}

/**
 * What a body at this address really does. Several actions can share one address (pause and
 * "end the pause and charge the card" both post to membership-actions): the action Breeze names
 * must match its body, and if the body also matches a riskier action there, that risk counts.
 */
export function judgeStep(entry: StudioActionEntry, body: unknown): { ok: true; risk: StudioActionRisk } | { ok: false; problem: string } {
  if (entry.match && !bodyMatches(body, entry.match)) {
    return { ok: false, problem: `"${entry.name}" needs these fields in its body exactly: ${JSON.stringify(entry.match).replace(/"\*"/g, "(any value)")}.` }
  }
  let risk = entry.risk
  for (const other of byRoute.get(`${entry.method} ${entry.path}`) ?? []) {
    if (other.id === entry.id || !other.match || !bodyMatches(body, other.match)) continue
    if (other.notForBreeze) return { ok: false, problem: `That body would do "${other.name}", which the owner does themselves. Link ${other.page}.` }
    risk = maxRisk([risk, other.risk])
  }
  return { ok: true, risk }
}

export function studioActionById(id: string) {
  return byId.get(id) ?? null
}

const StepInput = z.object({
  action: z.string().trim().min(2).max(80),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional().nullable(),
  query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().nullable(),
  body: z.unknown().optional(),
  label: z.string().trim().min(2).max(200),
})

export const StudioActionProposalSchema = z.object({
  title: z.string().trim().min(2).max(100),
  summary: z.string().trim().min(2).max(600),
  steps: z.array(StepInput).min(1).max(MAX_STEPS),
  replacesCardId: z.string().regex(/^[a-z0-9]{10,40}$/).optional().nullable(),
})

export type StudioActionProposal = z.infer<typeof StudioActionProposalSchema>

export const STUDIO_ACTION_PROPOSAL_JSON_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "A short heading for the card, in the owner's words: 'Cancel Tuesday's 7am Reformer', 'Add 5 credits for Mary Byrne'." },
    summary: { type: "string", description: "One or two plain sentences: what will happen and anything the owner should know (who gets told, what can't be undone)." },
    steps: {
      type: "array",
      description: `1 to ${MAX_STEPS} steps, run in order when the owner approves. Several of the same action (cancel six classes) or different ones (move a client and add a credit) go in ONE proposal.`,
      items: {
        type: "object",
        properties: {
          action: { type: "string", description: "The id of an action from find_studio_action, exactly as given, e.g. 'class.cancel'." },
          params: { type: "object", description: "Every [name] in the action's path, with the real id from the studio's data, e.g. { \"id\": \"cm3x...\" }.", additionalProperties: { type: "string" } },
          query: { type: "object", description: "Query string values, only if the action lists any.", additionalProperties: { type: "string" } },
          body: { description: "The JSON body exactly in the shape the action describes (object), or null when it takes none. Only the fields that should change, unless the action says otherwise." },
          label: { type: "string", description: "One plain line the owner reads on the card for this step: 'Cancel Reformer Flow, Tue 3 Dec 7:00 (6 booked, they'll get an email)'." },
        },
        required: ["action", "label"],
      },
    },
    replacesCardId: { type: "string", description: "When this is an updated version of a card you showed earlier, that card's id, so the old one is put aside." },
  },
  required: ["title", "summary", "steps"],
} as const

export type StoredStep = {
  action: string
  name: string
  method: StudioActionEntry["method"]
  routePath: string
  url: string
  params: Record<string, string>
  body: unknown
  label: string
  risk: StudioActionRisk
  /** What changes, when the form was read first (only the fields that differ). */
  details?: string[]
}

export type StoredStudioAction = { title: string; summary: string; risk: StudioActionRisk; page: string | null; steps: StoredStep[] }

export type StepOutcome = { label: string; ok: boolean; status: number; message: string | null }

export type StudioActionCard = {
  id: string
  kind: "studio_action"
  title: string
  summary: string
  risk: StudioActionRisk
  page: string | null
  steps: Array<{ label: string; name: string; risk: StudioActionRisk; details: string[] }>
  state?: "done" | "partly" | "failed" | "dismissed"
  outcomes?: StepOutcome[]
}

/** Private values Breeze read back as «kept:N» placeholders, by placeholder (one chat question). */
export type KeptValues = Map<string, unknown>

/** Puts the real private values back into a body Breeze sends, in place of its placeholders. */
export function restoreKeptValues(value: unknown, kept: KeptValues): unknown {
  if (typeof value === "string") {
    if (kept.has(value)) return kept.get(value)
    return value.replace(/«kept:\d+»/g, (token) => (kept.has(token) ? String(kept.get(token)) : token))
  }
  if (Array.isArray(value)) return value.map((item) => restoreKeptValues(item, kept))
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, child]) => [key, restoreKeptValues(child, kept)]))
  }
  return value
}

export function maxRisk(risks: StudioActionRisk[]): StudioActionRisk {
  return risks.reduce<StudioActionRisk>((worst, risk) => (RISK_ORDER.indexOf(risk) > RISK_ORDER.indexOf(worst) ? risk : worst), "normal")
}

/** "{ name: 'Mat', capacity: 12 }" as plain lines for the card's details. */
function plainKey(path: string) {
  const last = path.split(".").filter((part) => !/^\d+$/.test(part)).slice(-2).join(" ")
  return last.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase()
}

function flatten(value: unknown, prefix = "", out = new Map<string, unknown>()) {
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) flatten(child, prefix ? `${prefix}.${key}` : key, out)
    if (Array.isArray(value) && value.length === 0) out.set(prefix, "(none)")
  } else out.set(prefix, value)
  return out
}

const shown = (value: unknown) => (value === null || value === undefined || value === "" ? "(empty)" : String(typeof value === "object" ? JSON.stringify(value) : value).slice(0, 80))

/**
 * For a whole-form save: only the fields whose value differs from what the form held when
 * Breeze read it ("price: 24 → 26"), so the card says what changes, not the whole form.
 */
export function changeLines(body: unknown, before: unknown): string[] {
  const old = flatten(before)
  const lines: string[] = []
  for (const [path, value] of flatten(body)) {
    if (/version$/i.test(path)) continue
    const parts = path.split(".")
    let previous: unknown = undefined
    let found = false
    // The page may load the form under a different top-level name than it saves it under.
    for (let start = 0; start < parts.length && !found; start += 1) {
      const suffix = parts.slice(start).join(".")
      for (const [oldPath, oldValue] of old) {
        if (oldPath === suffix || oldPath.endsWith(`.${suffix}`)) {
          previous = oldValue
          found = true
          break
        }
      }
    }
    if (found && JSON.stringify(previous) === JSON.stringify(value)) continue
    lines.push(found ? `${plainKey(path)}: ${shown(previous)} → ${shown(value)}` : `${plainKey(path)}: ${shown(value)}`)
    if (lines.length >= 12) break
  }
  return lines.length ? lines : ["Nothing else changes."]
}

function detailLines(body: unknown): string[] {
  if (body === null || body === undefined) return []
  if (typeof body !== "object" || Array.isArray(body)) return [String(JSON.stringify(body)).slice(0, 160)]
  return Object.entries(body as Record<string, unknown>)
    .slice(0, 14)
    .map(([key, value]) => {
      const label = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase()
      const shown = typeof value === "string" ? value : JSON.stringify(value)
      return `${label}: ${String(shown).slice(0, 140)}`
    })
}

function buildUrl(entry: StudioActionEntry, params: Record<string, string>, query: Record<string, string>) {
  let path = entry.path
  for (const name of entry.path.match(/\[([^\]]+)\]/g) ?? []) {
    const key = name.slice(1, -1).replace(/^\.\.\./, "")
    path = path.replace(name, encodeURIComponent(params[key]))
  }
  const search = new URLSearchParams(query).toString()
  return search ? `${path}?${search}` : path
}

/** Checks one proposed step against the catalogue. Returns a plain problem for Breeze to fix. */
export function checkStep(step: z.infer<typeof StepInput>, options: { moneyAllowed: boolean }): { ok: true; step: StoredStep } | { ok: false; problem: string } {
  const entry = byId.get(step.action)
  if (!entry) return { ok: false, problem: `"${step.action}" isn't an action. Use find_studio_action to get the right id.` }
  if (entry.notForBreeze) return { ok: false, problem: `"${entry.name}" is one the owner does themselves (${entry.notForBreeze}). Tell them in a line and link ${entry.page}.` }
  const params: Record<string, string> = {}
  for (const name of entry.path.match(/\[([^\]]+)\]/g) ?? []) {
    const key = name.slice(1, -1).replace(/^\.\.\./, "")
    const value = step.params?.[key]
    if (value === undefined || value === null || value === "") return { ok: false, problem: `"${entry.name}" needs params.${key} (${entry.params[key] ?? "an id"}). Look it up with query_studio_data first.` }
    if (!PARAM_VALUE.test(String(value))) return { ok: false, problem: `params.${key} doesn't look like an id. Use the id from the data, not a name.` }
    params[key] = String(value)
  }
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(step.query ?? {})) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(key) || String(value).length > 200) return { ok: false, problem: `The query value "${key}" isn't allowed.` }
    query[key] = String(value)
  }
  const body = step.body === undefined ? null : step.body
  if (body !== null && (typeof body !== "object" || Array.isArray(body)) && entry.method !== "DELETE") {
    return { ok: false, problem: `"${entry.name}" takes a JSON object as its body (${entry.body || "no body"}).` }
  }
  const bodyText = body === null ? "" : JSON.stringify(body)
  if (bodyText.includes("«kept:")) return { ok: false, problem: "Some «kept:N» values are from an earlier question and can't be filled back in. Call read_current_values again now, then propose with the new values." }
  if (bodyText.length > MAX_BODY_CHARS) return { ok: false, problem: "That step's body is too big. Split it into smaller steps." }
  const judged = judgeStep(entry, body)
  if (!judged.ok) return judged
  if (judged.risk === "money" && !options.moneyAllowed) {
    return { ok: false, problem: `"${entry.name}" moves money, and this studio has kept that for the owner's own hands. Tell them in a few friendly words, give the details they'll need, and link ${entry.page}.` }
  }
  return {
    ok: true,
    step: {
      action: entry.id,
      name: entry.name,
      method: entry.method,
      routePath: entry.path,
      url: buildUrl(entry, params, query),
      params,
      body,
      label: step.label,
      risk: judged.risk,
    },
  }
}

export function cardFrom(id: string, stored: StoredStudioAction): StudioActionCard {
  return {
    id,
    kind: "studio_action",
    title: stored.title,
    summary: stored.summary,
    risk: stored.risk,
    page: stored.page,
    steps: stored.steps.map((step) => ({ label: step.label, name: step.name, risk: step.risk, details: step.details ?? detailLines(step.body) })),
  }
}

export function stateOf(outcomes: StepOutcome[]): "done" | "partly" | "failed" {
  const ok = outcomes.filter((outcome) => outcome.ok).length
  return ok === outcomes.length ? "done" : ok === 0 ? "failed" : "partly"
}

/** A card as it stands now, for reopening a chat. */
export function studioActionCardState(status: string, result: unknown): Partial<StudioActionCard> {
  const outcomes = (result as { outcomes?: StepOutcome[] } | null)?.outcomes
  if (status === "DISMISSED" || status === "REPLACED") return { state: "dismissed" }
  if (outcomes && (status === "DONE" || status === "PARTLY" || status === "FAILED")) return { state: stateOf(outcomes), outcomes }
  return {}
}

/** One line for Breeze's memory of the chat: what happened to a card after it was shown. */
export function studioActionHistoryLine(title: string, status: string, result: unknown): string {
  const outcomes = (result as { outcomes?: StepOutcome[] } | null)?.outcomes ?? []
  if (status === "PENDING") return `[Card "${title}": waiting for the owner's Approve.]`
  if (status === "DISMISSED") return `[Card "${title}": the owner said not now. Nothing changed.]`
  if (status === "REPLACED") return `[Card "${title}": replaced by a newer version.]`
  if (status === "RUNNING") return `[Card "${title}": being done now.]`
  const failed = outcomes.filter((outcome) => !outcome.ok)
  const done = outcomes.length - failed.length
  const failures = failed.slice(0, 4).map((outcome) => `"${outcome.label}": ${outcome.message ?? "refused"}`).join("; ")
  return `[Card "${title}": the owner approved it. ${done} of ${outcomes.length} done.${failed.length ? ` Didn't work: ${failures}.` : ""}]`
}

/** For find_studio_action: everything Breeze needs to fill an action in. */
export function describeActionForBreeze(entry: StudioActionEntry) {
  return {
    id: entry.id,
    name: entry.name,
    does: entry.changes,
    page: entry.page,
    method: entry.method,
    path: entry.path,
    params: entry.params,
    body: entry.body || null,
    ...(entry.query ? { query: entry.query } : {}),
    risk: entry.risk,
    ...(entry.notForBreeze ? { ownerDoesThisThemselves: entry.notForBreeze } : {}),
  }
}
