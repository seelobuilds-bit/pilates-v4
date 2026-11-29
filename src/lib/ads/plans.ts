// Ads, first step (29 Nov 2026): edit plans. One press of "Write edit plans" is a run: Claude
// reads the tagged clip index and writes a few storylines, two versions each. Every plan starts
// as a draft; the owner approves or turns down each one. Nothing is rendered or published here.
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { AdsError, type AdsOwner } from "./access"
import { AdsAiError, writePlansWithClaude } from "./claude"
import { ClipTagsSchema, buildClipIndex, readStoredCues, type IndexClip } from "./clip-logic"
import {
  PLAN_RUN_STALE_MS,
  checkPlans,
  planLengthSeconds,
  readPlanBrief,
  readPlanDecision,
  readStoredPlan,
  storylineTitle,
  PlanBriefError,
  type EditPlan,
  type PlanBrief,
} from "./plan-logic"

/** The planner reads the newest clips first; a very large library is trimmed to this many. */
const MAX_CLIPS_IN_INDEX = 150
const MIN_READY_CLIPS = 2
const MAX_RUNS_PER_DAY = 20

const planSelect = {
  id: true,
  runId: true,
  storyline: true,
  storylineTitle: true,
  variant: true,
  title: true,
  lengthSeconds: true,
  plan: true,
  status: true,
  decidedById: true,
  decidedAt: true,
  createdAt: true,
} satisfies Prisma.AdEditPlanSelect

type PlanRow = Prisma.AdEditPlanGetPayload<{ select: typeof planSelect }>

function toPlanView(row: PlanRow, names: ReadonlyMap<string, string>) {
  const plan = readStoredPlan(row.plan)
  return {
    id: row.id,
    runId: row.runId,
    storyline: row.storyline,
    storylineTitle: row.storylineTitle,
    variant: row.variant,
    title: row.title,
    lengthSeconds: row.lengthSeconds,
    status: row.status as "DRAFT" | "APPROVED" | "REJECTED",
    decidedBy: row.decidedById ? names.get(row.decidedById) ?? "The studio owner" : null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    plan,
  }
}

export type AdPlanView = ReturnType<typeof toPlanView>

async function namesFor(userIds: readonly (string | null)[]) {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))]
  if (!ids.length) return new Map<string, string>()
  const users = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } })
  return new Map(users.map((user) => [user.id, [user.firstName, user.lastName].filter(Boolean).join(" ") || "The studio owner"]))
}

export async function listPlans(studioId: string) {
  const [rows, runs] = await Promise.all([
    db.adEditPlan.findMany({ where: { studioId }, orderBy: [{ createdAt: "desc" }, { storyline: "asc" }, { variant: "asc" }], select: planSelect, take: 120 }),
    db.adPlanRun.findMany({
      where: { studioId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, status: true, statusReason: true, brief: true, clipCount: true, createdAt: true },
    }),
  ])
  const names = await namesFor(rows.map((row) => row.decidedById))
  return {
    plans: rows.map((row) => toPlanView(row, names)),
    runs: runs.map((run) => {
      const stale = run.status === "WRITING" && Date.now() - run.createdAt.getTime() > PLAN_RUN_STALE_MS
      return {
        id: run.id,
        status: (stale ? "FAILED" : run.status) as "WRITING" | "DONE" | "FAILED",
        statusReason: stale ? "Writing the plans didn't finish. Try again." : run.statusReason,
        brief: run.brief as PlanBrief,
        clipCount: run.clipCount,
        createdAt: run.createdAt.toISOString(),
      }
    }),
  }
}

async function loadIndexClips(studioId: string): Promise<IndexClip[]> {
  const rows = await db.adClip.findMany({
    where: { studioId, status: "READY" },
    orderBy: { createdAt: "desc" },
    take: MAX_CLIPS_IN_INDEX,
    select: { id: true, title: true, durationSeconds: true, tags: true, transcriptCues: true },
  })
  return rows.flatMap((row) => {
    const tags = ClipTagsSchema.safeParse(row.tags)
    // A clip the tagger marked unusable (too dark, nothing happening) stays out of the plans.
    if (!tags.success || !tags.data.usable) return []
    return [{ id: row.id, title: row.title, durationSeconds: row.durationSeconds, tags: tags.data, cues: readStoredCues(row.transcriptCues) }]
  })
}

/**
 * Writes a fresh set of edit plans. The request waits for the answer (about a minute); the run
 * row records what was asked, how many clips were read and what it cost in tokens.
 */
export async function writePlans(owner: AdsOwner, body: unknown) {
  let brief: PlanBrief
  try {
    brief = readPlanBrief(body)
  } catch (error) {
    if (error instanceof PlanBriefError) throw new AdsError(error.message)
    throw error
  }

  const clips = await loadIndexClips(owner.studioId)
  if (clips.length < MIN_READY_CLIPS) throw new AdsError(`Edit plans need at least ${MIN_READY_CLIPS} tagged clips to work from. Add a few more clips first.`)

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const [recentRuns, inFlight] = await Promise.all([
    db.adPlanRun.count({ where: { studioId: owner.studioId, createdAt: { gte: since } } }),
    db.adPlanRun.count({ where: { studioId: owner.studioId, status: "WRITING", createdAt: { gte: new Date(Date.now() - PLAN_RUN_STALE_MS) } } }),
  ])
  if (inFlight > 0) throw new AdsError("Plans are already being written. Give it a minute.", 409)
  if (recentRuns >= MAX_RUNS_PER_DAY) throw new AdsError("That's a lot of plans for one day. Try again tomorrow.", 429)

  const studio = await db.studio.findUnique({
    where: { id: owner.studioId },
    select: { name: true, locations: { where: { isActive: true }, select: { city: true }, take: 12 } },
  })
  const towns = [...new Set((studio?.locations ?? []).map((location) => location.city.trim()).filter(Boolean))]
  const index = buildClipIndex(clips)
  const run = await db.adPlanRun.create({
    data: { studioId: owner.studioId, createdById: owner.userId, brief, clipCount: clips.length },
    select: { id: true },
  })

  try {
    const { output, usage } = await writePlansWithClaude({ studioName: studio?.name ?? "The studio", towns, brief, indexText: index.text, clipCount: clips.length })
    const aliases = new Map([...index.aliases].map(([alias, clip]) => [alias, { id: clip.id, durationSeconds: clip.durationSeconds }]))
    const checked = checkPlans(output, aliases, brief.lengthSeconds)
    if (!checked.plans.length) {
      // Either the planner said the footage can't carry an ad yet (its note says what to record),
      // or everything it wrote failed the checks.
      const note = output.note.replace(/\s+/g, " ").trim().slice(0, 500)
      const reason = output.plans.length
        ? "The plans that came back didn't pass our checks, so none were kept. Try again, or add more clips."
        : `These clips aren't enough for an ad yet.${note ? ` ${note}` : " Add a few more clips and try again."}`
      await db.adPlanRun.update({
        where: { id: run.id },
        data: { status: "FAILED", statusReason: reason, model: usage.model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, finishedAt: new Date() },
      })
      throw new AdsError(reason, output.plans.length ? 502 : 422)
    }
    await db.$transaction([
      db.adEditPlan.createMany({
        data: checked.plans.map((plan: EditPlan) => ({
          studioId: owner.studioId,
          runId: run.id,
          storyline: plan.storyline,
          storylineTitle: storylineTitle(plan.storyline),
          variant: plan.variant,
          title: plan.title,
          lengthSeconds: planLengthSeconds(plan),
          plan,
        })),
      }),
      db.adPlanRun.update({
        where: { id: run.id },
        data: { status: "DONE", statusReason: output.note.replace(/\s+/g, " ").trim().slice(0, 600) || null, model: usage.model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, finishedAt: new Date() },
      }),
    ])
    return { runId: run.id, written: checked.plans.length, dropped: checked.dropped.length }
  } catch (error) {
    if (error instanceof AdsError) throw error
    const reason = error instanceof AdsAiError ? error.message : "Writing the plans didn't finish. Try again."
    await db.adPlanRun.update({ where: { id: run.id }, data: { status: "FAILED", statusReason: reason, finishedAt: new Date() } }).catch(() => null)
    if (error instanceof AdsAiError) throw new AdsError(error.message, error.failure === "no_key" ? 503 : 502)
    throw error
  }
}

/** The owner's yes or no on one plan. An approval records who and when; it starts nothing. */
export async function decidePlan(owner: AdsOwner, planId: string, body: unknown) {
  const decision = readPlanDecision((body as { status?: unknown } | null)?.status)
  if (!decision) throw new AdsError("Choose approve or not this one.")
  const decided = decision === "DRAFT" ? { decidedById: null, decidedAt: null } : { decidedById: owner.userId, decidedAt: new Date() }
  const updated = await db.adEditPlan.updateMany({ where: { id: planId, studioId: owner.studioId }, data: { status: decision, ...decided } })
  if (updated.count !== 1) throw new AdsError("That plan is no longer here.", 404)
  const row = await db.adEditPlan.findFirst({ where: { id: planId, studioId: owner.studioId }, select: planSelect })
  if (!row) throw new AdsError("That plan is no longer here.", 404)
  return toPlanView(row, await namesFor([row.decidedById]))
}

export async function removePlan(owner: AdsOwner, planId: string) {
  const removed = await db.adEditPlan.deleteMany({ where: { id: planId, studioId: owner.studioId } })
  if (removed.count !== 1) throw new AdsError("That plan is no longer here.", 404)
}
