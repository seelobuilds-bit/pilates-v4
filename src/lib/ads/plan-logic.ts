// Ads, first step (29 Nov 2026): the edit-plan format and the checks every plan passes before
// a studio sees it. Pure: no database or network, so the regression test can load it.
//
// An edit plan says which clip opens (the hook), what follows, the captions and the length.
// The model only writes the plan; a renderer cuts the video from it later. The stored format
// is versioned so the renderer and the results loop can rely on it.
import { z } from "zod"

export const EDIT_PLAN_VERSION = 1

export const STORYLINES = [
  { key: "first-class-nerves", title: "First class nerves", about: "Speaks to someone who has never tried Reformer Pilates and is nervous about starting." },
  { key: "meet-the-instructor", title: "Meet the instructor", about: "A person, not a brand: the instructor's own words and face carry it." },
  { key: "inside-a-class", title: "Inside a class", about: "Shows what a class actually looks and feels like, start to finish." },
  { key: "the-offer", title: "The offer, straight up", about: "Leads with the deal and why to take it now." },
  { key: "member-story", title: "A member's story", about: "A real member says what changed for them." },
  { key: "studio-tour", title: "Look around the studio", about: "The space, the equipment and the feel of the place." },
] as const

export type StorylineKey = (typeof STORYLINES)[number]["key"]
const STORYLINE_KEYS = STORYLINES.map((storyline) => storyline.key) as [StorylineKey, ...StorylineKey[]]

export function storylineTitle(key: string) {
  return STORYLINES.find((storyline) => storyline.key === key)?.title ?? key
}

const SEGMENT_ROLES = ["hook", "build", "proof", "offer", "cta"] as const
export type SegmentRole = (typeof SEGMENT_ROLES)[number]

export const SEGMENT_ROLE_LABELS: Record<SegmentRole, string> = {
  hook: "Opening",
  build: "Middle",
  proof: "Proof",
  offer: "Offer",
  cta: "Ending",
}

const CALLS_TO_ACTION = ["BOOK_NOW", "LEARN_MORE", "SIGN_UP", "GET_OFFER"] as const

export const CALL_TO_ACTION_LABELS: Record<(typeof CALLS_TO_ACTION)[number], string> = {
  BOOK_NOW: "Book now",
  LEARN_MORE: "Learn more",
  SIGN_UP: "Sign up",
  GET_OFFER: "Get offer",
}

export const AD_LENGTHS = [15, 25, 40] as const

/** What the owner tells the planner. Everything but the goal is optional. */
export type PlanBrief = {
  goal: string
  offer: string
  audience: string
  lengthSeconds: (typeof AD_LENGTHS)[number]
}

export class PlanBriefError extends Error {}

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : ""
}

export function readPlanBrief(input: unknown): PlanBrief {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>
  const goal = text(body.goal, 300)
  if (goal.length < 5) throw new PlanBriefError("Say in a few words what the ad is for, for example \"Get new people to try the intro offer\".")
  const length = AD_LENGTHS.find((value) => value === Number(body.lengthSeconds)) ?? 25
  return { goal, offer: text(body.offer, 300), audience: text(body.audience, 300), lengthSeconds: length }
}

/** What the model returns. Clips are named by their index alias (c1, c2, ...). */
export const PlannerOutputSchema = z.object({
  plans: z.array(
    z.object({
      storyline: z.enum(STORYLINE_KEYS),
      variant: z.enum(["A", "B"]),
      title: z.string(),
      angle: z.string(),
      segments: z.array(
        z.object({
          clip: z.string(),
          startSeconds: z.number(),
          endSeconds: z.number(),
          role: z.enum(SEGMENT_ROLES),
          caption: z.string(),
          note: z.string(),
        })
      ),
      endCard: z.object({ headline: z.string(), subline: z.string(), button: z.string() }),
      adText: z.object({ primaryText: z.string(), headline: z.string(), callToAction: z.enum(CALLS_TO_ACTION) }),
    })
  ),
  note: z.string(),
})

export type PlannerOutput = z.infer<typeof PlannerOutputSchema>

export type EditPlanSegment = {
  clipId: string
  startSeconds: number
  endSeconds: number
  role: SegmentRole
  caption: string
  note: string
}

/** The stored plan (AdEditPlan.plan). Version 1. */
export type EditPlan = {
  version: typeof EDIT_PLAN_VERSION
  storyline: StorylineKey
  variant: "A" | "B"
  title: string
  angle: string
  format: { aspect: "9:16"; targetSeconds: number }
  segments: EditPlanSegment[]
  endCard: { headline: string; subline: string; button: string }
  adText: { primaryText: string; headline: string; callToAction: (typeof CALLS_TO_ACTION)[number] }
}

export const MIN_SEGMENT_SECONDS = 0.8
export const MAX_SEGMENT_SECONDS = 20
export const MIN_PLAN_SECONDS = 6
export const MAX_PLAN_SECONDS = 60
export const MAX_SEGMENTS = 10
export const MAX_PLANS_PER_RUN = 8

function round1(value: number) {
  return Math.round(value * 10) / 10
}

export function planLengthSeconds(plan: Pick<EditPlan, "segments">) {
  return round1(plan.segments.reduce((total, segment) => total + (segment.endSeconds - segment.startSeconds), 0))
}

export type PlanCheckClip = { id: string; durationSeconds: number | null }

/**
 * Turns the model's reply into plans that can be stored. A plan that names a clip that isn't
 * in the library, has no real opening, or is far too short or long is dropped with a reason;
 * small slips (a cut running a little past the end of a clip) are trimmed.
 */
export function checkPlans(output: PlannerOutput, clipsByAlias: ReadonlyMap<string, PlanCheckClip>, targetSeconds: number) {
  const plans: EditPlan[] = []
  const dropped: { title: string; reason: string }[] = []
  const seen = new Set<string>()

  for (const draft of output.plans.slice(0, MAX_PLANS_PER_RUN)) {
    const title = text(draft.title, 120) || `${storylineTitle(draft.storyline)} ${draft.variant}`
    const drop = (reason: string) => dropped.push({ title, reason })
    const key = `${draft.storyline}:${draft.variant}`
    if (seen.has(key)) {
      drop("A second copy of the same version.")
      continue
    }

    const segments: EditPlanSegment[] = []
    let problem: string | null = null
    for (const segment of draft.segments.slice(0, MAX_SEGMENTS)) {
      const source = clipsByAlias.get(segment.clip.trim().toLowerCase())
      if (!source) {
        problem = `It used a clip that isn't in the library (${text(segment.clip, 20)}).`
        break
      }
      const start = Math.max(0, segment.startSeconds)
      let end = segment.endSeconds
      if (source.durationSeconds && source.durationSeconds > 0) end = Math.min(end, source.durationSeconds)
      end = Math.min(end, start + MAX_SEGMENT_SECONDS)
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < MIN_SEGMENT_SECONDS) {
        problem = "One of its cuts was empty or ran past the end of the clip."
        break
      }
      segments.push({
        clipId: source.id,
        startSeconds: round1(start),
        endSeconds: round1(end),
        role: segment.role,
        caption: text(segment.caption, 90),
        note: text(segment.note, 200),
      })
    }
    if (problem) {
      drop(problem)
      continue
    }
    if (segments.length < 2) {
      drop("It had fewer than two cuts.")
      continue
    }
    if (segments[0].role !== "hook") {
      drop("It didn't start with an opening hook.")
      continue
    }
    const length = planLengthSeconds({ segments })
    if (length < MIN_PLAN_SECONDS || length > MAX_PLAN_SECONDS) {
      drop(`It came out at ${length} seconds, outside ${MIN_PLAN_SECONDS} to ${MAX_PLAN_SECONDS}.`)
      continue
    }

    seen.add(key)
    plans.push({
      version: EDIT_PLAN_VERSION,
      storyline: draft.storyline,
      variant: draft.variant,
      title,
      angle: text(draft.angle, 300),
      format: { aspect: "9:16", targetSeconds },
      segments,
      endCard: { headline: text(draft.endCard.headline, 60), subline: text(draft.endCard.subline, 90), button: text(draft.endCard.button, 30) },
      adText: {
        primaryText: text(draft.adText.primaryText, 500),
        headline: text(draft.adText.headline, 60),
        callToAction: draft.adText.callToAction,
      },
    })
  }
  return { plans, dropped }
}

/** Reads a stored plan back, refusing anything that isn't a version-1 plan. */
export function readStoredPlan(value: unknown): EditPlan | null {
  if (!value || typeof value !== "object") return null
  const plan = value as Partial<EditPlan>
  if (plan.version !== EDIT_PLAN_VERSION || !Array.isArray(plan.segments) || !plan.endCard || !plan.adText) return null
  return plan as EditPlan
}

export type PlanDecision = "APPROVED" | "REJECTED" | "DRAFT"

export function readPlanDecision(input: unknown): PlanDecision | null {
  return input === "APPROVED" || input === "REJECTED" || input === "DRAFT" ? input : null
}

/** A run still marked WRITING after this long died with its request. */
export const PLAN_RUN_STALE_MS = 6 * 60 * 1000
