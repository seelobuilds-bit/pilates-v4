// Which model answers a question. Quick chat goes to a fast, cheaper model; reports, campaigns
// and real analysis go to the stronger one. Pure: safe to test.

export type AssistantTier = "quick" | "deep"

export const ASSISTANT_TIERS: Record<AssistantTier, { model: string; effort: "low" | "medium" | "high"; maxTokens: number; envVar: string }> = {
  quick: { model: "claude-sonnet-5-5", effort: "low", maxTokens: 8000, envVar: "ASSISTANT_QUICK_MODEL" },
  deep: { model: "claude-opus-5-5", effort: "medium", maxTokens: 20000, envVar: "ASSISTANT_DEEP_MODEL" },
}

const DEEP_SIGNS =
  /\b(report|pdf|deep[- ]?dive|analy[sz]|insight|compare|comparison|versus|vs\.?|trend|breakdown|break (it|this|that|them) down|campaign|e-?mail (my|our|the|all|every)|win[- ]?back|segment|group of|why (is|are|did|do|has|have)|forecast|predict|strateg|recommend|what (should|would) (i|we)|plan for|audit|review of|all (my|our) (teachers|instructors|classes|clients|members))\b/i

const SHORT_GO_AHEAD = /^(yes|yep|yeah|ok(ay)?|sure|please|go( on| ahead| for it)?|do it|do that|make it|sounds good|perfect|great|both|all of (it|them)|the (first|second|third|last) one)\b/i

/** The stronger model for work that needs it; the quick one for everything else. */
export function pickAssistantTier(question: string, previousQuestions: readonly string[] = []): AssistantTier {
  const text = question.trim()
  if (DEEP_SIGNS.test(text) || text.length > 220) return "deep"
  // "Yes, do it" carries on at the level of whatever it is answering.
  const last = previousQuestions[previousQuestions.length - 1]
  if (last && text.length <= 60 && SHORT_GO_AHEAD.test(text)) return pickAssistantTier(last, previousQuestions.slice(0, -1))
  return "quick"
}

export function assistantModelFor(tier: AssistantTier, env: Record<string, string | undefined> = process.env) {
  const spec = ASSISTANT_TIERS[tier]
  // ASSISTANT_MODEL, when set, pins every question to one model (useful for comparing).
  return env.ASSISTANT_MODEL?.trim() || env[spec.envVar]?.trim() || spec.model
}
