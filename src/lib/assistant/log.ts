import { db } from "@/lib/db"
import type { AssistantUsage } from "./pricing"
import { assistantCostMicroUsd } from "./pricing"

// The record of every question: who asked, what was looked up, what it cost.
// It also feeds the monthly spending limit and the short memory of a conversation.

export type AssistantToolCallLog = { name: string; input: unknown; ok: boolean; ms: number }
export type AssistantRunStatus = "DONE" | "FAILED" | "LIMIT" | "DECLINED"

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
    select: { question: true, answer: true },
  })
  return rows.reverse().map((row) => ({ question: row.question, answer: row.answer ?? "" }))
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

