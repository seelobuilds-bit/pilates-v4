import { NextRequest, NextResponse } from "next/server"
import { ClassSeriesError, extendClassSeries, previewClassSeriesExtension } from "@/lib/class-series-server"
import { getSession } from "@/lib/session"

export const dynamic = "force-dynamic"

async function ownerStudioId() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") return null
  return session.user.studioId
}

function errorResponse(error: unknown) {
  if (error instanceof ClassSeriesError) {
    return NextResponse.json({ error: error.message }, { status: error.status })
  }
  console.error("Failed to extend class series:", error)
  return NextResponse.json({ error: "Failed to extend the class. Nothing was changed." }, { status: 500 })
}

// Preview: which weeks would be added up to ?until=YYYY-MM-DD and which are skipped.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const studioId = await ownerStudioId()
  const { classId } = await params
  if (!studioId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const preview = await previewClassSeriesExtension(studioId, classId, request.nextUrl.searchParams.get("until"))
    return NextResponse.json({ preview: true, ...preview })
  } catch (error) {
    return errorResponse(error)
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const studioId = await ownerStudioId()
  const { classId } = await params
  if (!studioId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const body = await request.json().catch(() => null)
    const result = await extendClassSeries(studioId, classId, body?.until)
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    return errorResponse(error)
  }
}
