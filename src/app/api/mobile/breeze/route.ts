import { NextRequest, NextResponse } from "next/server"
import { GET as webStatus } from "@/app/api/studio/assistant/route"
import { asMobileBreezeOwner, MOBILE_BREEZE_NO_STORE } from "@/lib/mobile-breeze"

export const dynamic = "force-dynamic"

// GET: should the owner's app show Breeze, and is it ready? Off for the studio = 404 (the app
// then shows nothing). No spend figures are sent to the app.
export async function GET(request: NextRequest) {
  return asMobileBreezeOwner(request, async () => {
    const response = await webStatus()
    if (!response.ok) return response
    const body = (await response.json().catch(() => null)) as { ready?: boolean; schemaReady?: boolean } | null
    return NextResponse.json({ on: true, ready: Boolean(body?.ready && body?.schemaReady) }, { headers: MOBILE_BREEZE_NO_STORE })
  })
}
