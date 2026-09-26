import { NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { loadSegmentProductCatalogue } from "@/lib/segment-products"

// GET - Everything the studio sells, for the "Bought a product" segment rule.
export async function GET() {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const products = await loadSegmentProductCatalogue(session.user.studioId)
    return NextResponse.json({ products })
  } catch (error) {
    console.error("Error loading segment products:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
