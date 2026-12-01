import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { getStudioFeatureValue, isStudioFeatureOn } from "@/lib/studio-features/store"
import { assistantMonthlyCapMicroUsd } from "@/lib/assistant/pricing"

// Every /api/studio/assistant route starts here. The studio always comes from the signed-in
// owner's session, never from the request and never from the assistant itself.

export const ASSISTANT_SWITCH = "staff.ownerAssistant" as const
export const ASSISTANT_LIMIT_SWITCH = "staff.ownerAssistantMonthlyLimit" as const

export type AssistantOwner = { studioId: string; userId: string; firstName: string | null }

export function isAssistantConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim())
}

/** For the dashboard shell: should this signed-in person see the assistant at all? */
export async function isAssistantOnForSession(user: { role?: string | null; studioId?: string | null } | null | undefined) {
  if (!user?.studioId || user.role !== "OWNER") return false
  try {
    return await isStudioFeatureOn(user.studioId, ASSISTANT_SWITCH)
  } catch {
    return false
  }
}

export async function requireAssistantOwner(): Promise<AssistantOwner | NextResponse> {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId
  if (!(await isStudioFeatureOn(studioId, ASSISTANT_SWITCH))) {
    return NextResponse.json({ error: "The assistant is not switched on for this studio." }, { status: 404 })
  }
  // Its figures are the Reports figures, so it follows the Reports module.
  const disabled = await requireStudioFeatureGate(studioId, "reportsEnabled", "Reports")
  if (disabled) return disabled
  return { studioId, userId: session.user.id, firstName: session.user.firstName || null }
}

export function isAssistantOwner(value: AssistantOwner | NextResponse): value is AssistantOwner {
  return !(value instanceof NextResponse)
}

/** The studio's monthly cap in micro-dollars, or null for no cap (the default). */
export async function assistantMonthlyLimitMicroUsd(studioId: string) {
  return assistantMonthlyCapMicroUsd(await getStudioFeatureValue(studioId, ASSISTANT_LIMIT_SWITCH))
}

/** True until prisma/sql/add_studio_assistant.sql has been applied. */
export function isMissingAssistantTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && error.meta?.code === "42P01"
}

export const ASSISTANT_NO_STORE = { "Cache-Control": "private, no-store" } as const
