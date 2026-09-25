export const TASK_TRACKER_TAG = "task-tracker-v1"
export const TASK_META_PREFIX = "CURRENT_TASK_V1\n"
export const TASK_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING_CUSTOMER", "RESOLVED", "CLOSED"] as const
export const TASK_PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW"] as const
export type TaskStatus = typeof TASK_STATUSES[number]
export type TaskPriority = typeof TASK_PRIORITIES[number]
export const TASK_STATUS_LABELS: Record<TaskStatus,string> = { OPEN:"Needs review", IN_PROGRESS:"In progress", WAITING_CUSTOMER:"Ready to check", RESOLVED:"Completed", CLOSED:"No longer needed" }
export const TASK_PRIORITY_LABELS: Record<TaskPriority,string> = { URGENT:"Urgent", HIGH:"High", MEDIUM:"Normal", LOW:"Low" }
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
  completedAt: string | null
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
// Completed and no-longer-needed items leave the working list for the Completed list.
export function taskIsDone(status: TaskStatus) {
  return status === "RESOLVED" || status === "CLOSED"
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
export type TrackerCompletion = {reference:string;note:string;completedAt?:string}
export function validateTrackerCompletions(completions: TrackerCompletion[]) {
  const references=new Set<string>()
  for(const item of completions){
    if(!item.reference || !item.note?.trim())throw new Error("Each completion needs a reference and a note")
    if(item.completedAt!==undefined && !Number.isFinite(Date.parse(item.completedAt)))throw new Error(`Invalid completion date: ${item.reference}`)
    if(references.has(item.reference))throw new Error(`Duplicate completion: ${item.reference}`)
    references.add(item.reference)
  }
}
// Stored history keeps the raw values; people read the tracker's own labels.
export function readableTaskNote(content: string) {
  const change = /^(Status|Priority) changed from ([A-Z_]+) to ([A-Z_]+)\.$/.exec(content)
  if (!change) return content
  const labels: Record<string,string> = change[1] === "Status" ? TASK_STATUS_LABELS : TASK_PRIORITY_LABELS
  return labels[change[2]] && labels[change[3]] ? `${change[1]} changed from ${labels[change[2]]} to ${labels[change[3]]}.` : content
}
// The reference shown on the board comes from the item's first metadata message, else its id.
// Imported items also carry it as a tag; requests a studio adds itself only have it here.
export function taskReference(id: string, messages: { content: string; isSystemMessage: boolean }[]) {
  const metaMessage = messages.find(m=>m.isSystemMessage && parseTaskMeta(m.content))
  return metaMessage ? parseTaskMeta(metaMessage.content)!.reference : id
}
// CURRENT picks a studio by name: every studio from the server list, plus any only seen on loaded items.
export function trackerStudioOptions(listed: readonly { id: string; name: string }[] | undefined, tasks: readonly { studioId: string; studioName: string }[]) {
  const names = new Map<string, string>()
  for (const task of tasks) if (task.studioId) names.set(task.studioId, task.studioName)
  for (const studio of listed ?? []) if (studio.id) names.set(studio.id, studio.name || names.get(studio.id) || "Studio")
  return [...names.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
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
