import { NextRequest } from "next/server"
import { GET as webConversations } from "@/app/api/studio/assistant/conversations/route"
import { asMobileBreezeOwner } from "@/lib/mobile-breeze"

export const dynamic = "force-dynamic"

// GET: the owner's recent chats with Breeze, newest first.
export async function GET(request: NextRequest) {
  return asMobileBreezeOwner(request, () => webConversations())
}
