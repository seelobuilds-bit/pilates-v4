import { NextRequest, NextResponse } from "next/server"
import { GET as webConversation } from "@/app/api/studio/assistant/conversations/[conversationId]/route"
import { asMobileBreezeOwner, mobileBreezeFileUrl, MOBILE_BREEZE_NO_STORE } from "@/lib/mobile-breeze"

export const dynamic = "force-dynamic"

type Turn = { files?: Array<{ url?: string }> }

// GET: one chat, oldest first, with each answer's files (app addresses) and review cards.
export async function GET(request: NextRequest, context: { params: Promise<{ conversationId: string }> }) {
  return asMobileBreezeOwner(request, async () => {
    const response = await webConversation(request, context)
    if (!response.ok) return response
    const body = (await response.json().catch(() => null)) as { turns?: Turn[] } | null
    const turns = (body?.turns ?? []).map((turn) => ({
      ...turn,
      files: (turn.files ?? []).map((file) => (typeof file?.url === "string" ? { ...file, url: mobileBreezeFileUrl(file.url) } : file)),
    }))
    return NextResponse.json({ turns }, { headers: MOBILE_BREEZE_NO_STORE })
  })
}
