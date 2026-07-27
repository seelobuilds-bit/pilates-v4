import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ promotionId: string }> }
) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const { promotionId } = await params
  const body = await request.json().catch(() => null)
  if (!body || typeof body.active !== "boolean") {
    return NextResponse.json({ error: "An active state is required" }, { status: 400 })
  }
  const updated = await db.promotion.updateMany({
    where: { id: promotionId, studioId: session.user.studioId },
    data: { active: body.active },
  })
  if (updated.count === 0) {
    return NextResponse.json({ error: "Discount code not found" }, { status: 404 })
  }
  const promotion = await db.promotion.findUnique({ where: { id: promotionId } })
  return NextResponse.json({ promotion })
}
