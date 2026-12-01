import { NextRequest } from "next/server"
import { POST as webChat } from "@/app/api/studio/assistant/chat/route"
import { asMobileBreezeOwner, relayBreezeAnswer } from "@/lib/mobile-breeze"

export const dynamic = "force-dynamic"
export const maxDuration = 300

// POST { question, conversationId }: the same job as the web panel's chat, answered a line at a
// time. If the app stops listening, the owner gets a "Breeze has finished" notification.
export async function POST(request: NextRequest) {
  // The web route reads the body itself; it gets the same text, unchanged.
  const raw = await request.text().catch(() => "")
  const forward = new NextRequest(request.url, { method: "POST", headers: request.headers, body: raw })
  let body: { question?: unknown; conversationId?: unknown } | null = null
  try {
    body = JSON.parse(raw)
  } catch {
    body = null
  }
  return asMobileBreezeOwner(request, async (owner) => {
    const response = await webChat(forward)
    const question = typeof body?.question === "string" ? body.question : ""
    const conversationId = typeof body?.conversationId === "string" ? body.conversationId : ""
    return relayBreezeAnswer(response, owner, conversationId, question)
  })
}
