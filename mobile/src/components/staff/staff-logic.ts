import type { MobileBootstrapResponse, MobileReportSeriesPoint, MobileRole, MobileScheduleItem, MobileStudioAppFeatures } from "../../types/mobile"

// Plain logic for the new team look (owners and instructors). No React here, so it can be tested on its own.

export type StaffAppSettings = { newLook: boolean; photos: string[] }

/**
 * What the server sent, or a development override. `override` is only passed in development builds
 * (EXPO_PUBLIC_STAFF_NEW_LOOK / EXPO_PUBLIC_STAFF_PHOTOS); store builds never pass it.
 */
export function resolveStaffAppSettings(
  bootstrap: MobileBootstrapResponse | null | undefined,
  override?: { newLook?: string | null; photos?: string | null } | null,
): StaffAppSettings {
  if (override && override.newLook === "1") {
    const photos = String(override.photos || "").split(",").map((url) => url.trim()).filter(Boolean)
    return { newLook: true, photos }
  }
  return { newLook: bootstrap?.staffApp?.newLook === true, photos: bootstrap?.staffApp?.photos ?? [] }
}

export function isStaffRole(role: MobileRole | string | null | undefined) {
  return role === "OWNER" || role === "TEACHER"
}

// ---------- Tabs ----------

export type StaffTabName = "index" | "schedule" | "inbox" | "reports" | "class-flows" | "workspace"

export type StaffTab = { name: StaffTabName; label: string; icon: string; activeIcon: string }

const TAB_DEFS: Record<StaffTabName, StaffTab> = {
  index: { name: "index", label: "Today", icon: "sunny-outline", activeIcon: "sunny" },
  schedule: { name: "schedule", label: "Schedule", icon: "calendar-outline", activeIcon: "calendar" },
  inbox: { name: "inbox", label: "Inbox", icon: "chatbubble-outline", activeIcon: "chatbubble" },
  reports: { name: "reports", label: "Figures", icon: "stats-chart-outline", activeIcon: "stats-chart" },
  "class-flows": { name: "class-flows", label: "Flows", icon: "play-circle-outline", activeIcon: "play-circle" },
  workspace: { name: "workspace", label: "Studio", icon: "grid-outline", activeIcon: "grid" },
}

function on(features: MobileStudioAppFeatures | null | undefined, key: keyof MobileStudioAppFeatures) {
  return !features || features[key] !== false
}

/** The floating bar's tabs (never more than five). */
export function staffTabs(role: MobileRole | string | null | undefined, features: MobileStudioAppFeatures | null | undefined): StaffTab[] {
  const names: StaffTabName[] = ["index", "schedule"]
  if (role === "OWNER") {
    if (on(features, "inboxEnabled")) names.push("inbox")
    if (on(features, "reportsEnabled")) names.push("reports")
  } else {
    if (on(features, "teacherInboxEnabled")) names.push("inbox")
    if (on(features, "classFlowsEnabled")) names.push("class-flows")
  }
  names.push("workspace")
  return names.map((name) => TAB_DEFS[name])
}

/** Which tab is lit for a screen: a class lights Schedule, a figure lights Figures, the rest light Studio. */
export function staffTabFor(routeName: string | null | undefined, tabs: StaffTab[]): StaffTabName | null {
  if (!routeName) return null
  const direct = tabs.find((tab) => tab.name === routeName)
  if (direct) return direct.name
  const parent = routeName.split("/")[0]
  const parentTab = tabs.find((tab) => tab.name === parent)
  if (parentTab) return parentTab.name
  return tabs.some((tab) => tab.name === "workspace") ? "workspace" : null
}

// ---------- Classes ----------

type ClassLike = Pick<MobileScheduleItem, "id" | "startTime" | "endTime" | "capacity" | "bookedCount"> & {
  checkedInCount?: number
  waitlistCount?: number
}

function startMs(item: Pick<MobileScheduleItem, "startTime">) {
  return new Date(item.startTime).getTime()
}

function endMs(item: Pick<MobileScheduleItem, "endTime">) {
  return new Date(item.endTime).getTime()
}

export type ClassPhase = "live" | "done" | "later"

export function classPhase(item: Pick<MobileScheduleItem, "startTime" | "endTime">, now = Date.now()): ClassPhase {
  if (endMs(item) <= now) return "done"
  if (startMs(item) <= now) return "live"
  return "later"
}

export function fillRatio(item: Pick<MobileScheduleItem, "capacity" | "bookedCount">) {
  if (!(item.capacity > 0)) return 0
  return Math.max(0, Math.min(1, item.bookedCount / item.capacity))
}

export function isFull(item: Pick<MobileScheduleItem, "capacity" | "bookedCount">) {
  return item.capacity > 0 && item.bookedCount >= item.capacity
}

/** The class shown big on Today: the one on now, else the next one, else the last one that finished. */
export function heroClass<T extends ClassLike>(items: T[], now = Date.now()): { item: T; phase: "live" | "next" | "done" } | null {
  const sorted = [...items].sort((a, b) => startMs(a) - startMs(b))
  const live = sorted.find((item) => classPhase(item, now) === "live")
  if (live) return { item: live, phase: "live" }
  const next = sorted.find((item) => startMs(item) > now)
  if (next) return { item: next, phase: "next" }
  const last = sorted[sorted.length - 1]
  return last ? { item: last, phase: "done" } : null
}

/** "in 25 min", "in 1 h 5 min" or "at 18:30" (more than three hours away). */
export function startsIn(startTime: string, now = Date.now(), clock?: (iso: string) => string) {
  const minutes = Math.max(0, Math.round((new Date(startTime).getTime() - now) / 60_000))
  if (minutes < 1) return "starting now"
  if (minutes < 60) return `in ${minutes} min`
  if (minutes < 180) {
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    return rest ? `in ${hours} h ${rest} min` : `in ${hours} h`
  }
  return clock ? `at ${clock(startTime)}` : `in ${Math.round(minutes / 60)} h`
}

export type DaySummary = {
  classes: number
  booked: number
  capacity: number
  /** Whole percent of places taken; null with no places. */
  fullPercent: number | null
  /** Null when the server didn't send check-ins (older server or switch off). */
  checkedIn: number | null
  waitlist: number | null
  classesWithWaitlist: number
}

export function daySummary(items: ClassLike[]): DaySummary {
  const booked = items.reduce((sum, item) => sum + Math.max(0, item.bookedCount || 0), 0)
  const capacity = items.reduce((sum, item) => sum + Math.max(0, item.capacity || 0), 0)
  const hasCheckIns = items.length > 0 && items.every((item) => typeof item.checkedInCount === "number")
  const hasWaitlist = items.length > 0 && items.every((item) => typeof item.waitlistCount === "number")
  return {
    classes: items.length,
    booked,
    capacity,
    fullPercent: capacity > 0 ? Math.round((booked / capacity) * 100) : null,
    checkedIn: hasCheckIns ? items.reduce((sum, item) => sum + (item.checkedInCount || 0), 0) : items.length === 0 ? 0 : null,
    waitlist: hasWaitlist ? items.reduce((sum, item) => sum + (item.waitlistCount || 0), 0) : items.length === 0 ? 0 : null,
    classesWithWaitlist: items.filter((item) => (item.waitlistCount || 0) > 0).length,
  }
}

/** "6 classes · 54 booked · 82% full" */
export function daySummaryLine(summary: DaySummary) {
  if (summary.classes === 0) return "No classes"
  const parts = [`${summary.classes} class${summary.classes === 1 ? "" : "es"}`, `${summary.booked} booked`]
  if (summary.fullPercent !== null) parts.push(`${summary.fullPercent}% full`)
  return parts.join(" · ")
}

export function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`
}

// ---------- Roster ----------

export type RosterStatus = "PENDING" | "CONFIRMED" | "CANCELLED" | "COMPLETED" | "NO_SHOW"

/** Statuses the attendance call can change between. */
export const ATTENDANCE_STATUSES = new Set<RosterStatus>(["CONFIRMED", "COMPLETED", "NO_SHOW"])

export function rosterStatusLabel(status: string) {
  if (status === "COMPLETED") return "Here"
  if (status === "NO_SHOW") return "No-show"
  if (status === "PENDING") return "Not paid yet"
  if (status === "CANCELLED") return "Cancelled"
  return "Booked"
}

export type RosterFilter = "all" | "waiting" | "here"

export function rosterMatches(status: string, filter: RosterFilter) {
  if (filter === "here") return status === "COMPLETED"
  if (filter === "waiting") return status !== "COMPLETED"
  return true
}

/** One tap on the round button: checks in, or undoes a check-in. */
export function nextCheckStatus(status: string): "COMPLETED" | "CONFIRMED" | null {
  if (!ATTENDANCE_STATUSES.has(status as RosterStatus)) return null
  return status === "COMPLETED" ? "CONFIRMED" : "COMPLETED"
}

export function initials(first: string | null | undefined, last: string | null | undefined) {
  const a = String(first || "").trim().charAt(0)
  const b = String(last || "").trim().charAt(0)
  return (a + b).toUpperCase() || "?"
}

// ---------- Figures ----------

export function changeTone(changePct: number | null | undefined): "up" | "down" | "flat" {
  if (typeof changePct !== "number" || !Number.isFinite(changePct) || changePct === 0) return "flat"
  return changePct > 0 ? "up" : "down"
}

export function changeLabel(changePct: number | null | undefined) {
  const tone = changeTone(changePct)
  if (tone === "flat") return "Same as before"
  return `${tone === "up" ? "+" : ""}${changePct}% vs before`
}

/** Bar heights 0-1 for one metric across the series (all zero = all flat). */
export function seriesBars(series: MobileReportSeriesPoint[] | null | undefined, metricId: string, maxBars = 30) {
  const values = (series || []).map((point) => {
    const value = point.metrics?.[metricId]
    return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0
  }).slice(-maxBars)
  const top = Math.max(0, ...values)
  return values.map((value) => (top > 0 ? value / top : 0))
}

/** The start and end dates (YYYY-MM-DD) for the last `days` days, today included. */
export function lastDaysRange(days: number, today = new Date()) {
  const end = new Date(today)
  end.setHours(0, 0, 0, 0)
  const start = new Date(end)
  start.setDate(start.getDate() - Math.max(1, days) + 1)
  const key = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
  return { startDate: key(start), endDate: key(end) }
}

// ---------- Studio grid ----------

export type StaffStudioTile = { id: string; title: string; subtitle: string; icon: string; route: string }

type WorkspaceFeatureLike = { id: string; label: string; description: string; icon: string; target: string; nativeRoute?: string }

/** Plain names for the grid (the same screens as the Workspace list). */
const TILE_WORDS: Record<string, { title: string; subtitle: string }> = {
  reports: { title: "Figures", subtitle: "How your classes are doing" },
  inbox: { title: "Inbox", subtitle: "Messages from clients" },
  "class-flows": { title: "Class flows", subtitle: "Videos and class plans" },
  classes: { title: "Classes", subtitle: "Class types and prices" },
  locations: { title: "Locations", subtitle: "Your studios and rooms" },
  clients: { title: "Clients", subtitle: "People, notes and bookings" },
  teachers: { title: "Instructors", subtitle: "Your teaching team" },
  community: { title: "Community", subtitle: "Posts for your members" },
  marketing: { title: "Marketing", subtitle: "Emails and offers" },
  leaderboards: { title: "Leaderboards", subtitle: "Goals and rankings" },
  payments: { title: "Payments", subtitle: "Money in and refunds" },
  invoices: { title: "Invoices", subtitle: "Bills and what's paid" },
  store: { title: "Store", subtitle: "Products and packs" },
  vault: { title: "Vault", subtitle: "Videos and courses" },
  social: { title: "Growth", subtitle: "Social posts and ideas" },
}

/**
 * The Studio grid: every workspace screen this person may open (the list already follows the studio's
 * switches), minus what is a tab, Home, Schedule and Settings (the profile card covers those).
 */
export function staffStudioTiles(
  role: MobileRole | string | null | undefined,
  workspace: WorkspaceFeatureLike[],
  features: MobileStudioAppFeatures | null | undefined,
): StaffStudioTile[] {
  const tabs = new Set(staffTabs(role, features).map((tab) => `/(app)${tab.name === "index" ? "" : `/${tab.name}`}`))
  const skip = new Set(["/(app)", "/(app)/schedule", "/(app)/profile"])
  const seen = new Set<string>()
  const tiles: StaffStudioTile[] = []
  for (const feature of workspace) {
    const route = feature.target === "native" ? feature.nativeRoute : undefined
    if (!route || skip.has(route) || tabs.has(route) || seen.has(route)) continue
    seen.add(route)
    const key = feature.id.replace(/^(owner|teacher)-/, "")
    const words = TILE_WORDS[key]
    tiles.push({
      id: feature.id,
      title: words?.title || feature.label,
      subtitle: role === "TEACHER" && key === "clients" ? "People in your classes" : words?.subtitle || feature.description,
      icon: feature.icon.replace(/-outline$/, ""),
      route,
    })
  }
  return tiles
}
