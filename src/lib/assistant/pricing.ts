// What a question costs CURRENT, worked out from the token counts the Claude API reports.
// Rates are US dollars per million tokens. Pure: safe to import anywhere and to test.

export type AssistantUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

type Rates = { input: number; output: number; cacheRead: number; cacheWrite: number }

const RATES: Record<string, Rates> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
}

/** An unknown model is priced as the dearest one, so the spending limit errs on the safe side. */
const FALLBACK_RATES = RATES["claude-fable-5-2"]

export function emptyAssistantUsage(): AssistantUsage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
}

export function addAssistantUsage(total: AssistantUsage, part: Partial<AssistantUsage>) {
  total.inputTokens += part.inputTokens ?? 0
  total.outputTokens += part.outputTokens ?? 0
  total.cacheReadTokens += part.cacheReadTokens ?? 0
  total.cacheWriteTokens += part.cacheWriteTokens ?? 0
  return total
}

/** Cost in millionths of a US dollar (a whole number, so sums never drift). */
export function assistantCostMicroUsd(model: string | null | undefined, usage: AssistantUsage) {
  const rates = (model && RATES[model]) || FALLBACK_RATES
  return Math.ceil(
    usage.inputTokens * rates.input +
      usage.outputTokens * rates.output +
      usage.cacheReadTokens * rates.cacheRead +
      usage.cacheWriteTokens * rates.cacheWrite
  )
}

export function microUsdToUsd(micro: number) {
  return Math.round(micro / 10_000) / 100
}

/**
 * A studio's monthly spending cap for Breeze, from the `staff.ownerAssistantMonthlyLimit` value
 * (whole US dollars). No cap unless one is set on purpose: empty, 0 or anything odd means no cap.
 */
export function assistantMonthlyCapMicroUsd(dollars: unknown): number | null {
  const value = typeof dollars === "number" ? dollars : Number(dollars)
  if (dollars === null || dollars === undefined || dollars === "" || !Number.isFinite(value) || value <= 0) return null
  return value * 1_000_000
}

/** True once this month's spend has reached a cap; never true when there is no cap. */
export function isAssistantCapReached(spentMicroUsd: number, capMicroUsd: number | null) {
  return capMicroUsd !== null && spentMicroUsd >= capMicroUsd
}
