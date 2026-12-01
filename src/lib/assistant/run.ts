import Anthropic from "@anthropic-ai/sdk"
import { createStepTextGate } from "./working-notes"
import { addAssistantUsage, emptyAssistantUsage, type AssistantUsage } from "./pricing"
import { ASSISTANT_SYSTEM_PROMPT } from "./prompt"
import { ASSISTANT_TIERS, assistantModelFor, pickAssistantTier } from "./routing"
import { ASSISTANT_ACTION_TOOLS, ASSISTANT_DATA_TOOL, ASSISTANT_TOOLS, describeToolCall, runAssistantTool, type AssistantFileCard, type AssistantToolContext } from "./tools"
import type { AssistantActionCard, CampaignProposal } from "./actions"
import type { StudioActionCard, StudioActionProposal } from "./studio-actions"
import type { AssistantRunStatus, AssistantToolCallLog } from "./log"

// One question, start to finish: Claude reads it, asks for look-ups from the fixed list in
// tools.ts, and writes the answer. The loop is ours so that every step can be capped, timed
// and logged. Nothing here can change the studio's data.

// If the model declines a request on safety grounds, the API retries it on another model itself.
const FALLBACK_BETA = "server-side-fallback-2026-07-01"
const MAX_STEPS = 8
const MAX_LOOKUPS = 14

export type AssistantEvent =
  | { t: "status"; text: string }
  | { t: "delta"; text: string }
  | { t: "file"; file: AssistantFileCard }
  | { t: "action"; action: AssistantActionCard | StudioActionCard }

export type AssistantTurnResult = {
  status: AssistantRunStatus
  answer: string
  model: string
  usage: AssistantUsage
  toolCalls: AssistantToolCallLog[]
}

/** The model a question with no special needs would use (for records made before the loop runs). */
export function assistantModel() {
  return assistantModelFor("quick")
}

function friendlyFailure(error: unknown) {
  if (error instanceof Anthropic.RateLimitError) return "I'm getting a lot of questions right now. Please try again in a minute."
  if (error instanceof Anthropic.APIConnectionError) return "I couldn't reach the AI just now. Please try again in a minute."
  if (error instanceof Anthropic.APIError) {
    console.warn(`[assistant] AI call failed (${error.status ?? "no status"})`)
    return "Something went wrong on my side. Please try again in a minute."
  }
  console.warn(`[assistant] turn failed (${error instanceof Error ? `${error.name}: ${error.message}` : "unknown"})`)
  return "Something went wrong on my side. Please try again in a minute."
}

export async function runAssistantTurn(input: {
  studioId: string
  studioContext: string
  history: ReadonlyArray<{ question: string; answer: string }>
  question: string
  saveReport: AssistantToolContext["saveReport"]
  rememberMeaning: AssistantToolContext["rememberMeaning"]
  proposeCampaign: (proposal: CampaignProposal) => ReturnType<AssistantToolContext["proposeCampaign"]>
  /** Present only where the studio lets Breeze prepare changes. */
  proposeStudioAction?: (proposal: StudioActionProposal) => ReturnType<AssistantToolContext["proposeStudioAction"]>
  readCurrent?: AssistantToolContext["readCurrent"]
  /** Present only where the database side of the free look-up is in place. */
  runQuery?: AssistantToolContext["runQuery"]
  emit: (event: AssistantEvent) => void
  signal: AbortSignal
  /** When the loop must be finished by (ms since epoch), so the route never runs out of time mid-answer. */
  deadline: number
}): Promise<AssistantTurnResult> {
  // Quick chat on the fast model, reports and analysis on the stronger one (routing.ts).
  const tier = pickAssistantTier(input.question, input.history.map((turn) => turn.question))
  const model = assistantModelFor(tier)
  const usage = emptyAssistantUsage()
  const toolCalls: AssistantToolCallLog[] = []
  let answer = ""
  let servedBy = model

  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) {
    return { status: "FAILED", answer: "The assistant isn't set up yet. Ask CURRENT to finish the set-up.", model, usage, toolCalls }
  }
  const anthropic = new Anthropic({ apiKey, timeout: 180_000, maxRetries: 1 })

  const ctx: AssistantToolContext = {
    studioId: input.studioId,
    reports: new Map(),
    showFile: (file) => input.emit({ t: "file", file }),
    saveReport: input.saveReport,
    rememberMeaning: input.rememberMeaning,
    proposeCampaign: async (proposal) => {
      const result = await input.proposeCampaign(proposal)
      if (result.ok) input.emit({ t: "action", action: result.card })
      return result
    },
    proposeStudioAction: async (proposal) => {
      if (!input.proposeStudioAction) return { ok: false as const, problem: "Breeze is set to read only for this studio." }
      const result = await input.proposeStudioAction(proposal)
      if (result.ok) input.emit({ t: "action", action: result.card })
      return result
    },
    readCurrent: input.readCurrent ?? (async () => ({ ok: false as const, problem: "Breeze is set to read only for this studio." })),
    runQuery: input.runQuery ?? (async () => ({ ok: false as const, problem: "The data look-up isn't set up on this site yet." })),
  }

  // The same list in the same order every time, so the saved copy of the prompt keeps being reused.
  const tools = [...ASSISTANT_TOOLS, ...(input.runQuery ? [ASSISTANT_DATA_TOOL] : []), ...(input.proposeStudioAction ? ASSISTANT_ACTION_TOOLS : [])]

  const messages: Anthropic.Beta.BetaMessageParam[] = []
  for (const turn of input.history) {
    messages.push({ role: "user", content: turn.question })
    messages.push({ role: "assistant", content: turn.answer })
  }
  messages.push({ role: "user", content: input.question })

  try {
    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (input.signal.aborted) break
      if (Date.now() > input.deadline) {
        answer ||= "That took longer than I'm allowed. Try asking for one thing at a time."
        return { status: "FAILED", answer, model: servedBy, usage, toolCalls }
      }

      const stream = anthropic.beta.messages.stream(
        {
          model,
          // The deep tier has room for a whole report outline (a table of every instructor, say).
          max_tokens: ASSISTANT_TIERS[tier].maxTokens,
          betas: [FALLBACK_BETA],
          fallbacks: "default",
          // The fixed instructions first (saved between questions), the studio's details after.
          system: [
            { type: "text", text: ASSISTANT_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
            { type: "text", text: input.studioContext },
          ],
          output_config: { effort: ASSISTANT_TIERS[tier].effort },
          tools,
          messages,
        },
        { signal: input.signal }
      )
      // Held back until the step ends, so a short working note before a look-up never reaches the owner.
      const gate = createStepTextGate((text) => input.emit({ t: "delta", text }))
      stream.on("text", (delta) => gate.push(delta))
      const message = await stream.finalMessage()
      servedBy = message.model || servedBy
      addAssistantUsage(usage, {
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
        cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
      })
      const toolUses = message.content.filter((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use")
      const lookUpFollows = toolUses.length > 0 && message.stop_reason === "tool_use"
      const stepText = gate.end(!lookUpFollows)
      answer += stepText

      if (message.stop_reason === "refusal") {
        const text = "That one's outside what I can help with, sorry! If you need a person, here you go: [Message the CURRENT team](/studio/talk-to-current)."
        if (!answer) input.emit({ t: "delta", text })
        return { status: "DECLINED", answer: answer || text, model: servedBy, usage, toolCalls }
      }

      if (!lookUpFollows) {
        if (message.stop_reason === "max_tokens") {
          const text = "\n\n(My answer was cut short. Ask me for one part at a time.)"
          input.emit({ t: "delta", text })
          answer += text
        }
        break
      }

      // The assistant's own turn goes back exactly as it came, then every look-up's result in one message.
      messages.push({ role: "assistant", content: message.content })
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
      for (const toolUse of toolUses) {
        if (toolCalls.length >= MAX_LOOKUPS) {
          results.push({ type: "tool_result", tool_use_id: toolUse.id, is_error: true, content: "Too many look-ups for one question. Answer with what you have." })
          continue
        }
        input.emit({ t: "status", text: describeToolCall(toolUse.name, toolUse.input) })
        const started = Date.now()
        let result: { content: string; isError: boolean }
        try {
          result = await runAssistantTool(ctx, toolUse.name, toolUse.input)
        } catch (error) {
          console.warn(`[assistant] look-up ${toolUse.name} failed (${error instanceof Error ? `${error.name}: ${error.message}` : "unknown"})`)
          result = { content: "That look-up failed just now. Tell the owner you couldn't get those figures and to try again in a minute.", isError: true }
        }
        toolCalls.push({ name: toolUse.name, input: toolUse.input, ok: !result.isError, ms: Date.now() - started })
        results.push({ type: "tool_result", tool_use_id: toolUse.id, content: result.content, ...(result.isError ? { is_error: true } : {}) })
      }
      messages.push({ role: "user", content: results })
      // A sentence written before a look-up is followed by more text: keep them apart.
      if (stepText && !stepText.endsWith("\n")) {
        input.emit({ t: "delta", text: "\n\n" })
        answer += "\n\n"
      }
    }
  } catch (error) {
    if (input.signal.aborted) return { status: "FAILED", answer, model: servedBy, usage, toolCalls }
    const text = friendlyFailure(error)
    input.emit({ t: "delta", text: answer ? `\n\n${text}` : text })
    return { status: "FAILED", answer: answer ? `${answer}\n\n${text}` : text, model: servedBy, usage, toolCalls }
  }

  if (!answer.trim()) {
    answer = "I couldn't put an answer together for that. Try asking it another way."
    input.emit({ t: "delta", text: answer })
    return { status: "FAILED", answer, model: servedBy, usage, toolCalls }
  }
  return { status: "DONE", answer, model: servedBy, usage, toolCalls }
}
