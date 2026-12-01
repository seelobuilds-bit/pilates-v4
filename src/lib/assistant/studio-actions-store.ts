import { db } from "@/lib/db"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { ACTIONS_SWITCH, cardFrom, changeLines, checkStep, maxRisk, MONEY_SWITCH, restoreKeptValues, studioActionById, type KeptValues, type StoredStep, type StoredStudioAction, type StudioActionProposal } from "./studio-actions"

// The Propose half of Breeze's actions (design in studio-actions.ts): checks what Breeze filled
// in against the catalogue and stores it as a card. Writes only Breeze's own card row.

/** Stores what Breeze proposes and returns the card. Changes nothing in the studio. */
export async function proposeStudioAction(owner: { studioId: string; userId: string }, conversationId: string, proposal: StudioActionProposal, kept: KeptValues = new Map(), reads: Map<string, unknown> = new Map()) {
  if (!(await isStudioFeatureOn(owner.studioId, ACTIONS_SWITCH))) {
    return { ok: false as const, problem: "This studio has Breeze set to read only, so it can't prepare changes. Give the owner the details and link the page where they can do it." }
  }
  const moneyAllowed = await isStudioFeatureOn(owner.studioId, MONEY_SWITCH)
  const steps: StoredStep[] = []
  for (const [index, raw] of proposal.steps.entries()) {
    // Private values Breeze only saw as «kept:N» go back in here, on the server.
    const checked = checkStep({ ...raw, body: restoreKeptValues(raw.body, kept) }, { moneyAllowed })
    if (!checked.ok) return { ok: false as const, problem: `Step ${index + 1}: ${checked.problem}` }
    const before = reads.get(checked.step.action)
    steps.push(before !== undefined && checked.step.body !== null ? { ...checked.step, details: changeLines(checked.step.body, before) } : checked.step)
  }
  const pages = [...new Set(steps.map((step) => studioActionById(step.action)?.page).filter((page): page is string => Boolean(page)))]
  const stored: StoredStudioAction = { title: proposal.title, summary: proposal.summary, risk: maxRisk(steps.map((step) => step.risk)), page: pages[0] ?? null, steps }
  if (proposal.replacesCardId) {
    await db.studioAssistantAction.updateMany({
      where: { id: proposal.replacesCardId, studioId: owner.studioId, userId: owner.userId, status: "PENDING" },
      data: { status: "REPLACED", decidedAt: new Date() },
    })
  }
  const row = await db.studioAssistantAction.create({
    data: { studioId: owner.studioId, userId: owner.userId, conversationId, kind: "studio_action", payload: JSON.parse(JSON.stringify(stored)) },
    select: { id: true },
  })
  return { ok: true as const, card: cardFrom(row.id, stored) }
}

