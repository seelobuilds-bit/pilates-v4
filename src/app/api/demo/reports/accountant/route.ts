import { NextRequest, NextResponse } from "next/server"
import { getDemoStudioId } from "@/lib/demo-studio"
import { respondWithAccountantExport } from "@/lib/reporting/accountant-export-loader"

export const dynamic = "force-dynamic"

export async function GET(request: NextRequest) {
  const studioId = await getDemoStudioId()
  if (!studioId) {
    return NextResponse.json({ error: "Demo studio not configured" }, { status: 404 })
  }
  try {
    return await respondWithAccountantExport(studioId, request.nextUrl.searchParams)
  } catch (error) {
    console.error("Failed to build demo accountant export:", error)
    return NextResponse.json({ error: "Could not build the export. Please try again." }, { status: 500 })
  }
}
