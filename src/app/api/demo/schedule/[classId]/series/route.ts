import { NextRequest, NextResponse } from "next/server"
import { loadClassSeries } from "@/lib/class-series-server"
import { getDemoStudioId } from "@/lib/demo-studio"

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const studioId = await getDemoStudioId()
  const { classId } = await params

  if (!studioId) {
    return NextResponse.json({ error: "Demo studio not configured" }, { status: 404 })
  }

  const series = await loadClassSeries(studioId, classId)
  if (!series) {
    return NextResponse.json({ error: "Class not found" }, { status: 404 })
  }
  return NextResponse.json(series)
}

export async function DELETE() {
  return NextResponse.json({ error: "Demo is read-only" }, { status: 403 })
}
