import { NextRequest } from "next/server"
import { POST as webDecision } from "@/app/api/studio/assistant/actions/[actionId]/route"
import { asMobileBreezeOwner } from "@/lib/mobile-breeze"

export const dynamic = "force-dynamic"
export const maxDuration = 120

// POST { decision: "approve" | "dismiss" }: the owner's own tap on a Breeze card. The same
// route as the web panel's Approve, run as this owner; money cards stay as the studio has them.
export async function POST(request: NextRequest, context: { params: Promise<{ actionId: string }> }) {
  return asMobileBreezeOwner(request, () => webDecision(request, context))
}
