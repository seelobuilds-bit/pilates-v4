import { Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { parsePromotionAdminFields } from "@/lib/promotion-admin"
import { PromotionError } from "@/lib/promotions"
import { getSession } from "@/lib/session"

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ promotionId: string }> }
) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const studioId = session.user.studioId
    const { promotionId } = await params
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid promotion payload" }, { status: 400 })
    }

    const isActiveOnlyUpdate = Object.keys(body).length === 1 && typeof body.active === "boolean"
    let data
    if (isActiveOnlyUpdate) {
      data = { active: body.active as boolean }
    } else {
      const fields = parsePromotionAdminFields(body)
      const [locationCount, classTypeCount] = await Promise.all([
        fields.locationIds.length
          ? db.location.count({ where: { studioId, id: { in: fields.locationIds } } })
          : 0,
        fields.classTypeIds.length
          ? db.classType.count({ where: { studioId, id: { in: fields.classTypeIds } } })
          : 0,
      ])
      if (locationCount !== fields.locationIds.length || classTypeCount !== fields.classTypeIds.length) {
        throw new PromotionError(
          "INVALID_SCOPE",
          "One or more selected promotion scopes do not belong to this studio."
        )
      }
      data = fields
    }

    const updated = await db.promotion.updateMany({
      where: { id: promotionId, studioId },
      data,
    })
    if (updated.count === 0) {
      return NextResponse.json({ error: "Discount code not found" }, { status: 404 })
    }
    const promotion = await db.promotion.findUnique({ where: { id: promotionId } })
    return NextResponse.json({ promotion })
  } catch (error) {
    if (error instanceof PromotionError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "That discount code already exists for this studio." }, { status: 409 })
    }
    console.error("Failed to update promotion:", error)
    return NextResponse.json({ error: "Failed to update discount code" }, { status: 500 })
  }
}
