import type { Prisma } from "@prisma/client"

// The studio's decision for a membership whose renewal set-up failed at
// checkout and whose paid period has already ended, kept in plan metadata
// renewalSetupRepair.studioDecision: "RESTART_NOW" switches renewal on and
// charges now; "DO_NOT_RESTART" lets the membership end normally.
export type RenewalSetupStudioDecision = "RESTART_NOW" | "DO_NOT_RESTART"

export function readRenewalSetupStudioDecision(metadata: Prisma.JsonValue | null): RenewalSetupStudioDecision | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null
  const state = (metadata as Record<string, unknown>).renewalSetupRepair
  if (!state || typeof state !== "object" || Array.isArray(state)) return null
  const decision = (state as Record<string, unknown>).studioDecision
  return decision === "RESTART_NOW" || decision === "DO_NOT_RESTART" ? decision : null
}
