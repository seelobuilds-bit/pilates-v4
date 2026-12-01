// Which model answers a question. Quick chat goes to a fast, cheaper model; reports, campaigns
// and real analysis go to the stronger one. Pure: safe to test.

export type AssistantTier = "quick" | "act" | "deep"

export const ASSISTANT_TIERS: Record<AssistantTier, { model: string; effort: "low" | "medium" | "high"; maxTokens: number; envVar: string }> = {
  // Charlie's choice (1 Dec 2026): questions on Sonnet at high, jobs on Opus at medium, reports and
  // analysis on Opus at high. Room for the extra thinking that higher effort brings.
  quick: { model: "claude-sonnet-5-5", effort: "high", maxTokens: 16000, envVar: "ASSISTANT_QUICK_MODEL" },
  // Doing something: find the action, look up the real ids, fill the card in carefully.
  act: { model: "claude-opus-5-5", effort: "medium", maxTokens: 16000, envVar: "ASSISTANT_ACT_MODEL" },
  deep: { model: "claude-opus-5-5", effort: "high", maxTokens: 32000, envVar: "ASSISTANT_DEEP_MODEL" },
}

const DEEP_SIGNS =
  /\b(report|pdf|deep[- ]?dive|analy[sz]|insight|compare|comparison|versus|vs\.?|trend|breakdown|break (it|this|that|them) down|campaign|e-?mail (my|our|the|all|every)|win[- ]?back|segment|group of|why (is|are|did|do|has|have)|forecast|predict|strateg|recommend|what (should|would) (i|we)|plan for|audit|review of|all (my|our) (teachers|instructors|classes|clients|members))\b/i

const ACTION_SIGNS =
  /\b(cancel|book|re-?book|move|swap|switch|add|create|set ?up|make (a|an|the) (class|offer|code|voucher|group|series|membership|pack)|set|change|rename|edit|update|pause|unpause|resume|end|stop|extend|delete|remove|archive|restore|send|text|message|reply|invite|assign|cover|schedule|reschedule|give|top ?up|credit|refund|charge|turn (on|off)|switch (on|off)|enable|disable|publish|unpublish|mark|check (her|him|them) in|waive|approve|decline)\b/i

const SHORT_GO_AHEAD = /^(yes|yep|yeah|ok(ay)?|sure|please|go( on| ahead| for it)?|do it|do that|make it|sounds good|perfect|great|both|all of (it|them)|the (first|second|third|last) one)\b/i

/** The stronger model for work that needs it; the quick one for everything else. */
export function pickAssistantTier(question: string, previousQuestions: readonly string[] = []): AssistantTier {
  const text = question.trim()
  if (DEEP_SIGNS.test(text) || text.length > 220) return "deep"
  if (ACTION_SIGNS.test(text)) return "act"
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
