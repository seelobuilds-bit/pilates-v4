import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { loadClientActivity } from "@/lib/client-activity-loader"

// Everything that has happened on a client's account, newest first, for the
// "Bookings & Commerce" tab of the client profile.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { clientId } = await params
    const activity = await loadClientActivity({
      studioId: session.user.studioId,
      clientId,
      searchParams: request.nextUrl.searchParams,
    })
    if (!activity) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }
    return NextResponse.json(activity)
  } catch (error) {
    console.error("Failed to load client activity:", error)
    return NextResponse.json({ error: "Failed to load activity" }, { status: 500 })
  }
}
