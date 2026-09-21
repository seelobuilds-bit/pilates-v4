import { NextRequest, NextResponse } from "next/server"
import { getDemoStudioId } from "@/lib/demo-studio"
import { loadClientActivity } from "@/lib/client-activity-loader"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const studioId = await getDemoStudioId()
    if (!studioId) {
      return NextResponse.json({ error: "Demo studio not configured" }, { status: 404 })
    }

    const { clientId } = await params
    const activity = await loadClientActivity({ studioId, clientId, searchParams: request.nextUrl.searchParams })
    if (!activity) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }
    return NextResponse.json(activity)
  } catch (error) {
    console.error("Failed to load demo client activity:", error)
    return NextResponse.json({ error: "Failed to load activity" }, { status: 500 })
  }
}
