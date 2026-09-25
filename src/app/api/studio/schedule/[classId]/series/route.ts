import { NextRequest, NextResponse } from "next/server"
import { ClassSeriesError, cancelClassSeries, loadClassSeries, parseSeriesCancelRequest } from "@/lib/class-series-server"
import { getSession } from "@/lib/session"

export const dynamic = "force-dynamic"

// How a class repeats, and every class a cancel choice would cover, with bookings
// and waitlists, so the owner sees the numbers before confirming.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()
  const { classId } = await params

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const series = await loadClassSeries(session.user.studioId, classId)
  if (!series) {
    return NextResponse.json({ error: "Class not found" }, { status: 404 })
  }
  return NextResponse.json(series)
}

// Cancels "only this class", "this and all later ones" or "all upcoming ones".
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()
  const { classId } = await params

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const choice = parseSeriesCancelRequest(await request.json().catch(() => null))
    const result = await cancelClassSeries({
      studioId: session.user.studioId,
      classId,
      ...choice,
      actorUserId: session.user.id,
    })
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    if (error instanceof ClassSeriesError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error("Failed to cancel class series:", error)
    return NextResponse.json(
      { error: "Something went wrong while cancelling. Open the class again to see what is left, then try again." },
      { status: 500 }
    )
  }
}
