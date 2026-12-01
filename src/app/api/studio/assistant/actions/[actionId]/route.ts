import { NextRequest, NextResponse } from "next/server"
import { ASSISTANT_NO_STORE, isAssistantOwner, requireAssistantOwner } from "@/lib/assistant/access"
import { approveAction, AssistantActionError, dismissAction } from "@/lib/assistant/actions"
import { approveStudioAction } from "@/lib/assistant/studio-actions-run"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"

export const dynamic = "force-dynamic"
// An approved card can hold up to 30 steps, each a full dashboard request.
export const maxDuration = 120

// POST: the owner's answer to something Breeze prepared. This is the only place a proposal
// becomes real, and it is an ordinary signed-in request from the owner's own click: Breeze has
// no tool that can reach it. Approving a campaign makes a client group and a DRAFT campaign;
// nothing is sent.
export async function POST(request: NextRequest, context: { params: Promise<{ actionId: string }> }) {
  // Approving can now do anything the owner can, so only the dashboard itself may ask.
  const origin = request.headers.get("origin")
  if ((origin && origin !== request.nextUrl.origin) || request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers: ASSISTANT_NO_STORE })
  }
  const owner = await requireAssistantOwner()
  if (!isAssistantOwner(owner)) return owner
  const { actionId } = await context.params
  const body = (await request.json().catch(() => null)) as { decision?: unknown; moneyConfirmed?: unknown } | null
  if (!/^[a-z0-9]{10,40}$/.test(actionId) || (body?.decision !== "approve" && body?.decision !== "dismiss")) {
    return NextResponse.json({ error: "That didn't work. Please try again." }, { status: 400, headers: ASSISTANT_NO_STORE })
  }
  try {
    if (body.decision === "dismiss") {
      await dismissAction(owner, actionId)
      return NextResponse.json({ ok: true }, { headers: ASSISTANT_NO_STORE })
    }
    const kind = await db.studioAssistantAction.findFirst({ where: { id: actionId, studioId: owner.studioId, userId: owner.userId }, select: { kind: true } })
    if (kind?.kind === "studio_action") {
      // Each step runs through the dashboard's own route, inside this request, as this owner.
      const done = await approveStudioAction(owner, actionId, request, { moneyConfirmed: body.moneyConfirmed === true })
      return NextResponse.json({ ok: true, ...done }, { headers: ASSISTANT_NO_STORE })
    }
    const disabled = await requireStudioFeatureGate(owner.studioId, "marketingEnabled", "Marketing")
    if (disabled) return disabled
    const result = await approveAction(owner, actionId)
    console.info("[assistant] action approved", { studioId: owner.studioId, userId: owner.userId, actionId, campaignId: result.campaignId })
    return NextResponse.json({ ok: true, url: result.url }, { headers: ASSISTANT_NO_STORE })
  } catch (error) {
    if (error instanceof AssistantActionError) return NextResponse.json({ error: error.message }, { status: error.status, headers: ASSISTANT_NO_STORE })
    console.error("[assistant] action failed", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error")
    return NextResponse.json({ error: "That didn't work. Please try again." }, { status: 500, headers: ASSISTANT_NO_STORE })
  }
}
