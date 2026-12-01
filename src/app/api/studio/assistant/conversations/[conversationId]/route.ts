import { NextRequest, NextResponse } from "next/server"
import { ASSISTANT_NO_STORE, isAssistantOwner, requireAssistantOwner } from "@/lib/assistant/access"
import { loadAssistantConversation } from "@/lib/assistant/log"

export const dynamic = "force-dynamic"

// GET: one of this owner's chats, with what each answer showed. Also how the panel learns that
// a job it started earlier (a long report, say) has finished.
export async function GET(_request: NextRequest, context: { params: Promise<{ conversationId: string }> }) {
  const owner = await requireAssistantOwner()
  if (!isAssistantOwner(owner)) return owner
  const { conversationId } = await context.params
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(conversationId)) return NextResponse.json({ turns: [] }, { headers: ASSISTANT_NO_STORE })
  try {
    return NextResponse.json({ turns: await loadAssistantConversation(owner, conversationId) }, { headers: ASSISTANT_NO_STORE })
  } catch (error) {
    console.error("[assistant]", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error")
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500, headers: ASSISTANT_NO_STORE })
  }
}
