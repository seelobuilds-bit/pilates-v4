export const TASK_TRACKER_TAG = "task-tracker-v1"
export const TASK_META_PREFIX = "CURRENT_TASK_V1\n"
export const TASK_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING_CUSTOMER", "RESOLVED", "CLOSED"] as const
export const TASK_PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW"] as const
export type TaskStatus = typeof TASK_STATUSES[number]
export type TaskPriority = typeof TASK_PRIORITIES[number]
export type TaskMeta = {
  reference: string
  kind: "task" | "case" | "milestone"
  shared: boolean
  summary: string
  evidence: string
  nextAction: string
  doneWhen: string
  auditStatus: string
  asOf: string
  source?: string
  boundary?: string
  children?: string[]
  dependencies?: string[]
  linkedWork?: string[]
  aliases?: string[]
  studioAction?: string
  technicalDetails?: {
    title: string
    summary: string
    evidence: string
    nextAction: string
    doneWhen: string
    auditStatus: string
    asOf: string
    source?: string
    boundary?: string
  }
}
export type TrackerTask = {
  id: string
  title: string
  studioId: string
  studioName: string
  status: TaskStatus
  priority: TaskPriority
  updatedAt: string
  meta: TaskMeta
  notes: { id: string; content: string; author: string; createdAt: string; system: boolean }[]
}
export type TrackerActor = { userId: string; role: "OWNER" | "HQ_ADMIN"; studioId: string | null; name: string }

export function trackerActor(user: { id?: string; role?: string; studioId?: string | null; firstName?: string; lastName?: string } | undefined): TrackerActor | null {
  if (!user?.id || !["OWNER", "HQ_ADMIN"].includes(user.role || "")) return null
  if (user.role === "OWNER" && !user.studioId) return null
  return { userId: user.id, role: user.role as TrackerActor["role"], studioId: user.studioId || null, name: [user.firstName,user.lastName].filter(Boolean).join(" ") || (user.role === "HQ_ADMIN" ? "CURRENT" : "Studio team") }
}
export function trackerScope(actor: TrackerActor, requestedStudio?: string | null) {
  if (actor.role === "OWNER") return { studioId: actor.studioId!, tags: { has: TASK_TRACKER_TAG } }
  return { ...(requestedStudio ? {studioId: requestedStudio} : {}), tags: { has: TASK_TRACKER_TAG } }
}
export function mayChangeTaskStatus(role: TrackerActor["role"], current: TaskStatus, next: TaskStatus) {
  if (role === "HQ_ADMIN") return TASK_STATUSES.includes(next)
  return (next === "RESOLVED" && current === "WAITING_CUSTOMER") || (next === "OPEN" && ["WAITING_CUSTOMER","RESOLVED","CLOSED"].includes(current))
}
export function parseTaskMeta(content: string): TaskMeta | null {
  if (!content.startsWith(TASK_META_PREFIX)) return null
  try {
    const value = JSON.parse(content.slice(TASK_META_PREFIX.length))
    if (!value || typeof value.reference !== "string" || !["task","case","milestone"].includes(value.kind)) return null
    return value as TaskMeta
  } catch { return null }
}
export function taskText(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0,max) : ""
}
export function taskFingerprint(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()
}

export function trackerMutationOriginAllowed(request: Request) {
  const origin=request.headers.get("origin")
  return (!origin || origin===new URL(request.url).origin) && request.headers.get("sec-fetch-site")!=="cross-site"
}
