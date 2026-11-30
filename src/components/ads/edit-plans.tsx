"use client"

import { useMemo, useState } from "react"
import { Check, Film, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { AD_LENGTHS, CALL_TO_ACTION_LABELS, SEGMENT_ROLE_LABELS } from "@/lib/ads/plan-logic"
import { formatCut, readError, type AdClipView, type AdPlanView, type AdsRun, type AdsSetup } from "./types"
import { formatLocalDate } from "@/lib/date-locale"

type PlansPayload = { plans: AdPlanView[]; runs: AdsRun[] }

function PlanCard({ plan, clips, busy, onDecide }: { plan: AdPlanView; clips: ReadonlyMap<string, AdClipView>; busy: boolean; onDecide: (status: "APPROVED" | "REJECTED" | "DRAFT") => void }) {
  const detail = plan.plan
  if (!detail) {
    return <li className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-500">This plan was saved in a format this page can no longer read.</li>
  }
  const missing = detail.segments.some((segment) => !clips.has(segment.clipId))
  return (
    <li className="flex flex-col rounded-xl border border-gray-200 bg-white">
      <div className="space-y-1 border-b border-gray-100 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-gray-900 px-1.5 py-0.5 text-xs font-semibold text-white">Version {plan.variant}</span>
          <span className="text-xs text-gray-500">{Math.round(plan.lengthSeconds)} seconds, upright (9:16)</span>
          {plan.status === "APPROVED" ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">Approved</span> : null}
          {plan.status === "REJECTED" ? <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">Not this one</span> : null}
        </div>
        <p className="text-base font-semibold text-gray-900">{plan.title}</p>
        {detail.angle ? <p className="text-sm text-gray-600">{detail.angle}</p> : null}
      </div>

      <ol className="divide-y divide-gray-100">
        {detail.segments.map((segment, index) => {
          const clip = clips.get(segment.clipId)
          return (
            <li key={index} className="flex gap-3 p-3">
              <div className="h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-gray-100">
                {clip?.poster ? (
                  <img src={clip.poster} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-gray-400">
                    <Film className="h-5 w-5" />
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs text-gray-500">
                  <span className="font-semibold text-gray-900">{SEGMENT_ROLE_LABELS[segment.role]}</span>
                  {" · "}
                  {clip ? clip.title : <span className="text-amber-800">this clip was removed</span>}
                  {" · "}
                  {formatCut(segment.startSeconds)} to {formatCut(segment.endSeconds)}
                </p>
                {segment.caption ? <p className="break-words text-sm font-medium text-gray-900">&ldquo;{segment.caption}&rdquo;</p> : <p className="text-sm text-gray-400">No words on screen</p>}
                {segment.note ? <p className="text-xs text-gray-500">{segment.note}</p> : null}
              </div>
            </li>
          )
        })}
      </ol>

      <div className="space-y-3 border-t border-gray-100 p-4 text-sm">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Closing card</p>
          <p className="font-medium text-gray-900">{detail.endCard.headline}</p>
          {detail.endCard.subline ? <p className="text-gray-600">{detail.endCard.subline}</p> : null}
          {detail.endCard.button ? <p className="text-xs text-gray-500">Button: {detail.endCard.button}</p> : null}
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Text beside the ad</p>
          <p className="whitespace-pre-line break-words text-gray-700">{detail.adText.primaryText}</p>
          <p className="mt-1 text-xs text-gray-500">
            Headline: {detail.adText.headline} · Button: {CALL_TO_ACTION_LABELS[detail.adText.callToAction]}
          </p>
        </div>
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-gray-100 p-4">
        {plan.status === "DRAFT" ? (
          <>
            <Button type="button" size="sm" disabled={busy || missing} onClick={() => onDecide("APPROVED")}>
              <Check className="mr-1.5 h-4 w-4" />
              Approve
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onDecide("REJECTED")}>
              <X className="mr-1.5 h-4 w-4" />
              Not this one
            </Button>
            {missing ? <span className="text-xs text-amber-800">A clip it uses was removed, so it can&apos;t be approved.</span> : null}
          </>
        ) : (
          <>
            <p className="text-xs text-gray-500">
              {plan.status === "APPROVED" ? "Approved" : "Turned down"}
              {plan.decidedBy ? ` by ${plan.decidedBy}` : ""}
              {plan.decidedAt ? ` on ${formatLocalDate(new Date(plan.decidedAt), { day: "numeric", month: "short" })}` : ""}.
              {plan.status === "APPROVED" ? " Nothing is made or published yet: turning plans into videos comes next." : ""}
            </p>
            <button type="button" className="text-xs font-medium text-gray-700 underline underline-offset-2" disabled={busy} onClick={() => onDecide("DRAFT")}>
              Undo
            </button>
          </>
        )}
      </div>
    </li>
  )
}

export function EditPlans({ clips, plans, runs, setup, onPlansChange }: { clips: AdClipView[]; plans: AdPlanView[]; runs: AdsRun[]; setup: AdsSetup; onPlansChange: (payload: PlansPayload) => void }) {
  const [goal, setGoal] = useState("")
  const [offer, setOffer] = useState("")
  const [audience, setAudience] = useState("")
  const [lengthSeconds, setLengthSeconds] = useState<number>(25)
  const [writing, setWriting] = useState(false)
  const [message, setMessage] = useState<{ tone: "problem" | "note"; text: string } | null>(null)
  const [busyPlan, setBusyPlan] = useState<string | null>(null)

  const clipsById = useMemo(() => new Map(clips.map((clip) => [clip.id, clip])), [clips])
  const usable = clips.filter((clip) => clip.status === "READY" && clip.tags?.usable).length
  const latestRun = runs[0]

  // Newest set of plans first; inside a set, one row per storyline with its two versions.
  const groups = useMemo(() => {
    const byRun = new Map<string, Map<string, AdPlanView[]>>()
    for (const plan of plans) {
      const storylines = byRun.get(plan.runId) ?? new Map<string, AdPlanView[]>()
      storylines.set(plan.storyline, [...(storylines.get(plan.storyline) ?? []), plan].sort((a, b) => a.variant.localeCompare(b.variant)))
      byRun.set(plan.runId, storylines)
    }
    return [...byRun.entries()].map(([runId, storylines]) => ({ runId, run: runs.find((run) => run.id === runId) ?? null, storylines: [...storylines.values()] }))
  }, [plans, runs])

  const write = async () => {
    setMessage(null)
    setWriting(true)
    try {
      const response = await fetch("/api/studio/ads/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ goal, offer, audience, lengthSeconds }),
      })
      if (!response.ok) {
        setMessage({ tone: "problem", text: await readError(response) })
        return
      }
      const body = (await response.json()) as PlansPayload & { written: number; dropped: number }
      onPlansChange({ plans: body.plans, runs: body.runs })
      setMessage({
        tone: "note",
        text: `${body.written} ${body.written === 1 ? "plan" : "plans"} written.${body.dropped ? ` ${body.dropped} more didn't pass our checks and were left out.` : ""} Read each one and approve the ones you like.`,
      })
    } catch {
      setMessage({ tone: "problem", text: "Writing the plans didn't finish. Check your connection and try again." })
    } finally {
      setWriting(false)
    }
  }

  const decide = async (plan: AdPlanView, status: "APPROVED" | "REJECTED" | "DRAFT") => {
    setBusyPlan(plan.id)
    try {
      const response = await fetch(`/api/studio/ads/plans/${plan.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) })
      if (!response.ok) {
        setMessage({ tone: "problem", text: await readError(response) })
        return
      }
      const body = (await response.json()) as { plan: AdPlanView }
      onPlansChange({ plans: plans.map((entry) => (entry.id === body.plan.id ? body.plan : entry)), runs })
    } finally {
      setBusyPlan(null)
    }
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">Edit plans</h2>
        <p className="text-sm text-gray-500">
          A plan says which clip opens the ad, what follows, the words on screen and the text beside it. You get a few storylines, two versions of each, and approve the ones you want.
        </p>
      </div>

      <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ads-goal">What is the ad for?</Label>
            <Input id="ads-goal" value={goal} maxLength={300} onChange={(event) => setGoal(event.target.value)} placeholder="Get new people to try the intro offer" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ads-offer">The offer (optional)</Label>
            <Input id="ads-offer" value={offer} maxLength={300} onChange={(event) => setOffer(event.target.value)} placeholder="3 classes for €30, new members only" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ads-audience">Who is it for? (optional)</Label>
            <Input id="ads-audience" value={audience} maxLength={300} onChange={(event) => setAudience(event.target.value)} placeholder="People nearby who have never tried Reformer" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-gray-900">Length</span>
          <div className="flex gap-1.5" role="radiogroup" aria-label="Ad length">
            {AD_LENGTHS.map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={lengthSeconds === value}
                onClick={() => setLengthSeconds(value)}
                className={`rounded-full border px-3 py-1 text-sm ${lengthSeconds === value ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 bg-white text-gray-700 hover:border-gray-400"}`}
              >
                About {value} seconds
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={() => void write()} disabled={writing || usable < 2 || goal.trim().length < 5 || !setup.aiReady}>
            {writing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {writing ? "Writing plans" : "Write edit plans"}
          </Button>
          <p className="text-sm text-gray-500">
            {writing
              ? "This takes a minute or two. Keep this page open."
              : usable < 2
                ? "Add at least two clips first, and wait until they show as ready."
                : `Works from your ${usable} ready ${usable === 1 ? "clip" : "clips"}.`}
          </p>
        </div>
        {message ? (
          <p className={`rounded-lg px-3 py-2 text-sm ${message.tone === "problem" ? "border border-amber-200 bg-amber-50 text-amber-900" : "bg-gray-50 text-gray-700"}`}>{message.text}</p>
        ) : null}
        {!message && latestRun?.status === "FAILED" ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Last time: {latestRun.statusReason || "writing the plans didn't finish."}</p>
        ) : null}
      </div>

      {groups.length ? (
        groups.map((group) => (
          <div key={group.runId} className="space-y-4">
            {group.run ? (
              <div className="space-y-1">
                <p className="text-sm font-semibold text-gray-900">
                  {group.run.brief.goal}
                  <span className="ml-2 font-normal text-gray-500">
                    {formatLocalDate(new Date(group.run.createdAt), { day: "numeric", month: "short" })}, from {group.run.clipCount} clips
                  </span>
                </p>
                {group.run.status === "DONE" && group.run.statusReason ? <p className="text-sm text-gray-600">Tip: {group.run.statusReason}</p> : null}
              </div>
            ) : null}
            {group.storylines.map((versions) => (
              <div key={versions[0].storyline} className="space-y-2">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-500">{versions[0].storylineTitle}</h3>
                <ul className="grid gap-3 lg:grid-cols-2">
                  {versions.map((plan) => (
                    <PlanCard key={plan.id} plan={plan} clips={clipsById} busy={busyPlan === plan.id} onDecide={(status) => void decide(plan, status)} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))
      ) : (
        <EmptyState variant="card" size="sm" title="No edit plans yet" description="Once a couple of clips are ready, say what the ad is for and press Write edit plans." />
      )}
    </section>
  )
}
