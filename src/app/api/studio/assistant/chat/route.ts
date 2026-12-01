import { after, NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import {
  ASSISTANT_NO_STORE,
  assistantMonthlyLimitMicroUsd,
  isAssistantConfigured,
  isAssistantOwner,
  isMissingAssistantTable,
  requireAssistantOwner,
} from "@/lib/assistant/access"
import {
  assistantSpendThisMonthMicroUsd,
  isAssistantBusyForStudio,
  finishAssistantRun,
  loadAssistantHistory,
  loadStudioMeanings,
  recordAssistantRun,
  saveAssistantReport,
  saveStudioMeaning,
  startAssistantRun,
} from "@/lib/assistant/log"
import { emptyAssistantUsage, isAssistantCapReached } from "@/lib/assistant/pricing"
import { proposeCampaign } from "@/lib/assistant/actions"
import { ACTIONS_SWITCH } from "@/lib/assistant/studio-actions"
import { proposeStudioAction } from "@/lib/assistant/studio-actions-store"
import { readCurrentForBreeze } from "@/lib/assistant/studio-actions-run"
import type { KeptValues } from "@/lib/assistant/studio-actions"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { isBreezeDataReady, runBreezeQuery } from "@/lib/assistant/data-query"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { assistantStudioContext } from "@/lib/assistant/prompt"
import { assistantModel, runAssistantTurn, type AssistantEvent } from "@/lib/assistant/run"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"
// A big studio's report can take a while to build, and the answer is written after it.
export const maxDuration = 300
const LOOP_BUDGET_MS = 250_000

const Body = z.object({
  question: z.string().trim().min(1).max(2000),
  conversationId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
})

type WireEvent = AssistantEvent | { t: "run"; id: string } | { t: "done"; status: string } | { t: "error"; text: string }

// POST: one question from the owner. The answer comes back a line at a time (one JSON object
// per line) so the words appear as they are written.
export async function POST(request: NextRequest) {
  const owner = await requireAssistantOwner()
  if (!isAssistantOwner(owner)) return owner

  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Type a question first (up to 2,000 characters)." }, { status: 400, headers: ASSISTANT_NO_STORE })
  }
  const { question, conversationId } = parsed.data
  if (!isAssistantConfigured()) {
    return NextResponse.json({ error: "The assistant isn't set up yet. Ask CURRENT to finish the set-up." }, { status: 503, headers: ASSISTANT_NO_STORE })
  }

  const started = Date.now()
  let history: Awaited<ReturnType<typeof loadAssistantHistory>>
  let limitReached: boolean
  let busy: boolean
  let studio: { name: string; stripeCurrency: string | null; timezone: string | null } | null
  try {
    const [spent, limit, busyNow, past, studioRow] = await Promise.all([
      assistantSpendThisMonthMicroUsd(owner.studioId),
      assistantMonthlyLimitMicroUsd(owner.studioId),
      isAssistantBusyForStudio(owner.studioId),
      loadAssistantHistory(owner, conversationId),
      db.studio.findUnique({ where: { id: owner.studioId }, select: { name: true, stripeCurrency: true, timezone: true } }),
    ])
    limitReached = isAssistantCapReached(spent, limit)
    busy = busyNow
    history = past
    studio = studioRow
  } catch (error) {
    if (isMissingAssistantTable(error)) {
      return NextResponse.json({ error: "The assistant needs a database update before it can be used. Ask CURRENT to finish the set-up." }, { status: 409, headers: ASSISTANT_NO_STORE })
    }
    console.error("[assistant]", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error")
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500, headers: ASSISTANT_NO_STORE })
  }
  if (!studio) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const [dataReady, meanings, actionsOn] = await Promise.all([
    isBreezeDataReady(),
    loadStudioMeanings(owner.studioId),
    isStudioFeatureOn(owner.studioId, ACTIONS_SWITCH).catch(() => false),
  ])
  // Keeps the function alive until the job has finished and saved, even when the browser has
  // stopped listening. Never left to run loose: a paused job would hold database connections.
  let jobFinished: () => void = () => undefined
  const jobDone = new Promise<void>((resolve) => {
    jobFinished = resolve
  })
  after(() => jobDone)

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true
      const send = (event: WireEvent) => {
        if (!open) return
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
        } catch {
          open = false
        }
      }

      if (limitReached || busy) {
        const text = limitReached
          ? "I've used up this month's allowance for your studio, so I'm resting until the 1st. If you need a hand before then: [Message the CURRENT team](/studio/talk-to-current)."
          : "Phew, that's a lot of questions in one hour! Give me a few minutes to catch my breath."
        send({ t: "delta", text })
        // Awaited: nothing is left running after the reply has gone.
        await recordAssistantRun({ owner, conversationId, question, answer: text, status: "LIMIT", toolCalls: [], model: null, usage: emptyAssistantUsage(), durationMs: Date.now() - started }).catch(() => null)
        send({ t: "done", status: "LIMIT" })
        jobFinished()
        controller.close()
        return
      }

      // From here the question is a job with its own record: it runs to the end and saves its
      // answer even if the owner closes the panel, switches chat or leaves the page. The panel
      // picks the result up from the record when it comes back.
      const cards: { files: unknown[]; actions: unknown[] } = { files: [], actions: [] }
      const emit = (event: AssistantEvent) => {
        if (event.t === "file") cards.files.push(event.file)
        // A campaign card replaces the campaign card before it; change cards add up (one
        // that replaces an earlier card says so itself, and that card is put aside).
        if (event.t === "action") {
          cards.actions = event.action.kind === "campaign_draft"
            ? [...cards.actions.filter((card) => (card as { kind?: string }).kind !== "campaign_draft"), event.action]
            : [...cards.actions, event.action]
        }
        send(event)
      }
      // Private values Breeze read back as placeholders during this question, for filling back in.
      const kept: KeptValues = new Map()
      const reads = new Map<string, unknown>()
      // Stopped only by its own time limit, never by the browser going away.
      const job = new AbortController()
      let runId: string | null = null
      try {
        runId = await startAssistantRun({ owner, conversationId, question, model: assistantModel() })
        send({ t: "run", id: runId })
        const result = await runAssistantTurn({
          studioId: owner.studioId,
          studioContext: assistantStudioContext({ name: studio.name, currency: studio.stripeCurrency, timeZone: studio.timezone, ownerFirstName: owner.firstName, meanings }),
          history,
          question,
          saveReport: (spec) => saveAssistantReport(owner, spec),
          rememberMeaning: (term, meaning) => saveStudioMeaning(owner, term, meaning),
          proposeCampaign: async (proposal) => {
            // Campaigns belong to the Marketing module: a studio without it gets a plain no.
            if (await requireStudioFeatureGate(owner.studioId, "marketingEnabled", "Marketing")) {
              return { ok: false as const, problem: "Marketing isn't switched on for this studio, so a campaign can't be prepared. Tell the owner, and offer the CURRENT team link." }
            }
            return proposeCampaign(owner, conversationId, proposal)
          },
          proposeStudioAction: actionsOn ? (proposal) => proposeStudioAction(owner, conversationId, proposal, kept, reads) : undefined,
          // Reads the page's own data as this owner, inside this (the owner's) request.
          readCurrent: actionsOn ? (action, params, query) => readCurrentForBreeze(request, action, params, query, kept, reads) : undefined,
          runQuery: dataReady ? (sql) => runBreezeQuery(owner.studioId, sql) : undefined,
          emit,
          signal: job.signal,
          deadline: started + LOOP_BUDGET_MS,
        })
        // The record is written before the job ends, so no work outlives it.
        await finishAssistantRun(runId, {
          answer: result.answer || null,
          status: result.status,
          toolCalls: result.toolCalls,
          model: result.model,
          usage: result.usage,
          durationMs: Date.now() - started,
          cards,
        }).catch((error) => console.error("[assistant] could not save the record", error instanceof Error ? error.message : error))
        send({ t: "done", status: result.status })
      } catch (error) {
        console.error("[assistant]", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error")
        if (runId) {
          await finishAssistantRun(runId, { answer: null, status: "FAILED", toolCalls: [], model: assistantModel(), usage: emptyAssistantUsage(), durationMs: Date.now() - started, cards }).catch(() => null)
        }
        send({ t: "error", text: "Something went wrong. Please try again." })
      } finally {
        job.abort()
        jobFinished()
        try {
          controller.close()
        } catch {
          // Already closed by the browser going away.
        }
      }
    },
  })

  return new Response(stream, {
    headers: { ...ASSISTANT_NO_STORE, "Content-Type": "application/x-ndjson; charset=utf-8", "X-Accel-Buffering": "no" },
  })
}
