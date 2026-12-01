import { NextResponse } from "next/server"
import {
  ASSISTANT_NO_STORE,
  assistantMonthlyLimitMicroUsd,
  isAssistantConfigured,
  isAssistantOwner,
  isMissingAssistantTable,
  requireAssistantOwner,
} from "@/lib/assistant/access"
import { assistantSpendThisMonthMicroUsd } from "@/lib/assistant/log"
import { isAssistantCapReached } from "@/lib/assistant/pricing"

export const dynamic = "force-dynamic"

// GET: is the assistant ready for this owner, and has the studio reached this month's limit?
export async function GET() {
  const owner = await requireAssistantOwner()
  if (!isAssistantOwner(owner)) return owner
  try {
    const [spent, limit] = await Promise.all([
      assistantSpendThisMonthMicroUsd(owner.studioId),
      assistantMonthlyLimitMicroUsd(owner.studioId),
    ])
    return NextResponse.json(
      { ready: isAssistantConfigured(), schemaReady: true, limitReached: isAssistantCapReached(spent, limit) },
      { headers: ASSISTANT_NO_STORE }
    )
  } catch (error) {
    if (isMissingAssistantTable(error)) {
      return NextResponse.json({ ready: false, schemaReady: false, limitReached: false }, { headers: ASSISTANT_NO_STORE })
    }
    console.error("[assistant]", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error")
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500, headers: ASSISTANT_NO_STORE })
  }
}
