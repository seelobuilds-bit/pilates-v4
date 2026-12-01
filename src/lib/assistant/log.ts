import { db } from "@/lib/db"
import { studioActionCardState, studioActionHistoryLine } from "./studio-actions"
import type { AssistantUsage } from "./pricing"
import { assistantCostMicroUsd } from "./pricing"

// The record of every question: who asked, what was looked up, what it cost.
// It also feeds the monthly spending limit and the short memory of a conversation.

export type AssistantToolCallLog = { name: string; input: unknown; ok: boolean; ms: number }
export type AssistantRunStatus = "DONE" | "FAILED" | "LIMIT" | "DECLINED"
export type AssistantRunCards = { files: unknown[]; actions: unknown[] }
/** A question still marked as being answered after this long did not finish (the server stopped). */
const RUNNING_GIVE_UP_MS = 6 * 60 * 1000

const QUESTIONS_PER_HOUR = 40

function startOfMonthUtc(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}

export async function assistantSpendThisMonthMicroUsd(studioId: string) {
  const result = await db.studioAssistantRun.aggregate({
    where: { studioId, createdAt: { gte: startOfMonthUtc() } },
    _sum: { costMicroUsd: true },
  })
  return result._sum.costMicroUsd ?? 0
}

export async function isAssistantBusyForStudio(studioId: string) {
  const count = await db.studioAssistantRun.count({
    where: { studioId, createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
  })
  return count >= QUESTIONS_PER_HOUR
}

/** The last few questions and answers of this conversation, oldest first. Same owner, same studio. */
export async function loadAssistantHistory(owner: { studioId: string; userId: string }, conversationId: string) {
  const rows = await db.studioAssistantRun.findMany({
    where: { studioId: owner.studioId, userId: owner.userId, conversationId, status: "DONE", answer: { not: null } },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: { question: true, answer: true, cards: true },
  })
  // What happened to the change cards each answer showed (approved, put aside, what failed), so
  // Breeze knows on the next question without asking.
  const cardIds = rows.flatMap((row) => cardList(row.cards).filter((card) => card.kind === "studio_action").map((card) => card.id))
  const states = cardIds.length
    ? await db.studioAssistantAction.findMany({ where: { id: { in: cardIds }, studioId: owner.studioId }, select: { id: true, status: true, result: true } })
    : []
  const stateById = new Map(states.map((state) => [state.id, state]))
  return rows.reverse().map((row) => {
    const notes = cardList(row.cards)
      .filter((card) => card.kind === "studio_action")
      .map((card) => {
        const state = stateById.get(card.id)
        return state ? studioActionHistoryLine(card.title ?? "change", state.status, state.result) : null
      })
      .filter(Boolean)
    return { question: row.question, answer: [row.answer ?? "", ...notes].join("\n\n") }
  })
}

function cardList(cards: unknown): Array<{ id: string; kind?: string; title?: string }> {
  const actions = cards && typeof cards === "object" ? (cards as { actions?: unknown }).actions : null
  return Array.isArray(actions) ? actions.filter((card): card is { id: string; kind?: string; title?: string } => Boolean(card) && typeof (card as { id?: unknown }).id === "string") : []
}

export async function recordAssistantRun(input: {
  owner: { studioId: string; userId: string }
  conversationId: string
  question: string
  answer: string | null
  status: AssistantRunStatus
  toolCalls: AssistantToolCallLog[]
  model: string | null
  usage: AssistantUsage
  durationMs: number
}) {
  const row = await db.studioAssistantRun.create({
    data: {
      studioId: input.owner.studioId,
      userId: input.owner.userId,
      conversationId: input.conversationId,
      question: input.question.slice(0, 4000),
      answer: input.answer ? input.answer.slice(0, 20_000) : null,
      status: input.status,
      toolCalls: JSON.parse(JSON.stringify(input.toolCalls.slice(0, 40))),
      model: input.model,
      inputTokens: input.usage.inputTokens,
      outputTokens: input.usage.outputTokens,
      cacheReadTokens: input.usage.cacheReadTokens,
      cacheWriteTokens: input.usage.cacheWriteTokens,
      costMicroUsd: assistantCostMicroUsd(input.model, input.usage),
      durationMs: input.durationMs,
    },
    select: { id: true, costMicroUsd: true },
  })
  return row
}

export async function saveAssistantReport(owner: { studioId: string; userId: string }, spec: { title: string }) {
  const row = await db.studioAssistantReport.create({
    data: { studioId: owner.studioId, userId: owner.userId, title: spec.title.slice(0, 200), spec: JSON.parse(JSON.stringify(spec)) },
    select: { id: true },
  })
  return row.id
}

/** A saved report, only ever for the owner's own studio. */
export async function loadAssistantReport(studioId: string, id: string) {
  return db.studioAssistantReport.findFirst({ where: { id, studioId }, select: { id: true, title: true, spec: true } })
}

/** Marks a question as being answered. The job then runs to the end even if the owner looks away. */
export async function startAssistantRun(input: { owner: { studioId: string; userId: string }; conversationId: string; question: string; model: string }) {
  const row = await db.studioAssistantRun.create({
    data: {
      studioId: input.owner.studioId,
      userId: input.owner.userId,
      conversationId: input.conversationId,
      question: input.question.slice(0, 4000),
      status: "RUNNING",
      model: input.model,
    },
    select: { id: true },
  })
  return row.id
}

export async function finishAssistantRun(
  id: string,
  input: { answer: string | null; status: AssistantRunStatus; toolCalls: AssistantToolCallLog[]; model: string | null; usage: AssistantUsage; durationMs: number; cards: AssistantRunCards }
) {
  await db.studioAssistantRun.update({
    where: { id },
    data: {
      answer: input.answer ? input.answer.slice(0, 20_000) : null,
      status: input.status,
      toolCalls: JSON.parse(JSON.stringify(input.toolCalls.slice(0, 40))),
      model: input.model,
      inputTokens: input.usage.inputTokens,
      outputTokens: input.usage.outputTokens,
      cacheReadTokens: input.usage.cacheReadTokens,
      cacheWriteTokens: input.usage.cacheWriteTokens,
      costMicroUsd: assistantCostMicroUsd(input.model, input.usage),
      durationMs: input.durationMs,
      cards: JSON.parse(JSON.stringify(input.cards)),
    },
  })
}

function shownStatus(status: string, createdAt: Date) {
  return status === "RUNNING" && Date.now() - createdAt.getTime() > RUNNING_GIVE_UP_MS ? "FAILED" : status
}

/** This owner's chats, newest first: the first question is the chat's name. */
export async function listAssistantConversations(owner: { studioId: string; userId: string }) {
  const rows = await db.studioAssistantRun.findMany({
    where: { studioId: owner.studioId, userId: owner.userId },
    orderBy: { createdAt: "desc" },
    take: 300,
    select: { conversationId: true, question: true, status: true, createdAt: true },
  })
  const chats = new Map<string, { id: string; title: string; updatedAt: string; questions: number; running: boolean }>()
  for (const row of rows) {
    const chat = chats.get(row.conversationId)
    const running = shownStatus(row.status, row.createdAt) === "RUNNING"
    if (!chat) chats.set(row.conversationId, { id: row.conversationId, title: row.question.slice(0, 80), updatedAt: row.createdAt.toISOString(), questions: 1, running })
    else {
      // Rows arrive newest first, so the last one seen is the chat's first question.
      chat.title = row.question.slice(0, 80)
      chat.questions += 1
      chat.running ||= running
    }
  }
  return [...chats.values()].slice(0, 30)
}

/** One chat, oldest first, with what each answer showed and where each review card stands now. */
export async function loadAssistantConversation(owner: { studioId: string; userId: string }, conversationId: string) {
  const rows = await db.studioAssistantRun.findMany({
    where: { studioId: owner.studioId, userId: owner.userId, conversationId },
    orderBy: { createdAt: "asc" },
    take: 80,
    select: { id: true, question: true, answer: true, status: true, cards: true, createdAt: true },
  })
  const cardsOf = (row: (typeof rows)[number]) => (row.cards && typeof row.cards === "object" ? (row.cards as unknown as Partial<AssistantRunCards>) : {})
  const actionIds = rows.flatMap((row) => (cardsOf(row).actions ?? []).map((card) => (card as { id?: unknown }).id)).filter((id): id is string => typeof id === "string")
  const actions = actionIds.length
    ? await db.studioAssistantAction.findMany({ where: { id: { in: actionIds }, studioId: owner.studioId }, select: { id: true, status: true, result: true } })
    : []
  const actionState = new Map(actions.map((action) => [action.id, action]))
  return rows.map((row) => {
    const cards = cardsOf(row)
    return {
      id: row.id,
      question: row.question,
      answer: row.answer ?? "",
      status: shownStatus(row.status, row.createdAt),
      files: Array.isArray(cards.files) ? cards.files : [],
      actions: (Array.isArray(cards.actions) ? cards.actions : []).map((card) => {
        const current = actionState.get((card as { id: string }).id)
        if ((card as { kind?: string }).kind === "studio_action") return { ...(card as object), ...(current ? studioActionCardState(current.status, current.result) : {}) }
        const campaignId = (current?.result as { campaignId?: string } | null)?.campaignId
        return {
          ...(card as object),
          ...(current?.status === "APPROVED" ? { state: "approved", url: campaignId ? `/studio/marketing/campaigns/${campaignId}` : undefined } : {}),
          ...(current?.status === "DISMISSED" || current?.status === "REPLACED" ? { state: "dismissed" } : {}),
        }
      }),
    }
  })
}

const MAX_MEANINGS = 40

/** What words mean at this studio, as its owner told Breeze. */
export async function loadStudioMeanings(studioId: string) {
  try {
    return await db.studioAssistantMemory.findMany({ where: { studioId }, orderBy: { updatedAt: "desc" }, take: MAX_MEANINGS, select: { term: true, meaning: true } })
  } catch {
    // Before the table exists Breeze simply has nothing saved.
    return []
  }
}

/** Saves (or replaces) one meaning for the owner's own studio. An empty meaning forgets the word. */
export async function saveStudioMeaning(owner: { studioId: string; userId: string }, termRaw: string, meaningRaw: string) {
  const term = termRaw.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 60)
  const meaning = meaningRaw.trim().replace(/\s+/g, " ").slice(0, 300)
  if (!term) return { ok: false as const, problem: "There was no word to remember." }
  if (!meaning) {
    await db.studioAssistantMemory.deleteMany({ where: { studioId: owner.studioId, term } })
    return { ok: true as const, term, forgotten: true }
  }
  const count = await db.studioAssistantMemory.count({ where: { studioId: owner.studioId, NOT: { term } } })
  if (count >= MAX_MEANINGS) return { ok: false as const, problem: "That's the most I can remember for one studio. Ask the owner which older one to forget first." }
  await db.studioAssistantMemory.upsert({
    where: { studioId_term: { studioId: owner.studioId, term } },
    create: { studioId: owner.studioId, term, meaning, updatedById: owner.userId },
    update: { meaning, updatedById: owner.userId },
  })
  return { ok: true as const, term, forgotten: false }
}

