import { NextResponse } from "next/server"
import { ASSISTANT_NO_STORE, isAssistantOwner, isMissingAssistantTable, requireAssistantOwner } from "@/lib/assistant/access"
import { listAssistantConversations } from "@/lib/assistant/log"

export const dynamic = "force-dynamic"

// GET: this owner's chats with Breeze, newest first.
export async function GET() {
  const owner = await requireAssistantOwner()
  if (!isAssistantOwner(owner)) return owner
  try {
    return NextResponse.json({ conversations: await listAssistantConversations(owner) }, { headers: ASSISTANT_NO_STORE })
  } catch (error) {
    if (isMissingAssistantTable(error)) return NextResponse.json({ conversations: [] }, { headers: ASSISTANT_NO_STORE })
    console.error("[assistant]", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error")
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500, headers: ASSISTANT_NO_STORE })
  }
}
