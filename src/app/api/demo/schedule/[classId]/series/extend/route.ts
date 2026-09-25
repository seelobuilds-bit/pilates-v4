import { NextRequest, NextResponse } from "next/server"
import { ClassSeriesError, previewClassSeriesExtension } from "@/lib/class-series-server"
import { getDemoStudioId } from "@/lib/demo-studio"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const studioId = await getDemoStudioId()
  const { classId } = await params

  if (!studioId) {
    return NextResponse.json({ error: "Demo studio not configured" }, { status: 404 })
  }

  try {
    const preview = await previewClassSeriesExtension(studioId, classId, request.nextUrl.searchParams.get("until"))
    return NextResponse.json({ preview: true, ...preview })
  } catch (error) {
    if (error instanceof ClassSeriesError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error("Failed to preview demo class extension:", error)
    return NextResponse.json({ error: "Failed to preview" }, { status: 500 })
  }
}

export async function POST() {
  return NextResponse.json({ error: "Demo is read-only" }, { status: 403 })
}
