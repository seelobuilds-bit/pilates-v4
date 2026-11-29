import type { AdClipView } from "@/lib/ads/clips"
import type { AdPlanView } from "@/lib/ads/plans"
import type { PlanBrief } from "@/lib/ads/plan-logic"

export type { AdClipView, AdPlanView }

export type AdsRun = {
  id: string
  status: "WRITING" | "DONE" | "FAILED"
  statusReason: string | null
  brief: PlanBrief
  clipCount: number
  createdAt: string
}

export type AdsSetup = { aiReady: boolean; wordsReady: boolean; storageReady: boolean }

export type AdsOverview = {
  schemaReady: boolean
  setup: AdsSetup
  clips: AdClipView[]
  plans: AdPlanView[]
  runs: AdsRun[]
}

export function formatSeconds(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return ""
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`
}

/** "0:03.5" style, for cut points inside a clip. */
export function formatCut(seconds: number) {
  const safe = Math.max(0, seconds)
  const minutes = Math.floor(safe / 60)
  const rest = safe - minutes * 60
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`
}

export function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export async function readError(response: Response) {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  return typeof body?.error === "string" ? body.error : "Something went wrong. Please try again."
}
