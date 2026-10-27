import { Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { parsePromotionAdminFields } from "@/lib/promotion-admin"
import { PromotionError, validatePromotionCode } from "@/lib/promotions"
import { getSession } from "@/lib/session"
import { isMissingReferralTable } from "@/lib/referrals"

export async function GET() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const studioId = session.user.studioId
  const listPromotions = (where: Prisma.PromotionWhereInput) =>
    db.promotion.findMany({
      where,
      orderBy: [{ active: "desc" }, { createdAt: "desc" }],
      include: {
        _count: {
          select: {
            redemptions: { where: { status: "REDEEMED" } },
            campaigns: true,
          },
        },
      },
    })
  // Refer a friend rewards are one-use codes made for one member each; they are listed in Refer a
  // friend, not here. Before that feature's tables exist, every code is listed as before.
  const promotions = await listPromotions({ studioId, referralReward: null }).catch((error) => {
    if (!isMissingReferralTable(error)) throw error
    return listPromotions({ studioId })
  })
  return NextResponse.json(
    { promotions },
    { headers: { "Cache-Control": "private, no-store" } }
  )
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const studioId = session.user.studioId
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid promotion payload" }, { status: 400 })
    }

    const normalizedCode = validatePromotionCode(body.code)
    const fields = parsePromotionAdminFields(body)
    const { locationIds, classTypeIds } = fields
    const [locationCount, classTypeCount] = await Promise.all([
      locationIds.length ? db.location.count({ where: { studioId, id: { in: locationIds } } }) : 0,
      classTypeIds.length ? db.classType.count({ where: { studioId, id: { in: classTypeIds } } }) : 0,
    ])
    if (locationCount !== locationIds.length || classTypeCount !== classTypeIds.length) {
      throw new PromotionError("INVALID_SCOPE", "One or more selected promotion scopes do not belong to this studio.")
    }

    const promotion = await db.promotion.create({
      data: {
        studioId,
        code: normalizedCode,
        normalizedCode,
        ...fields,
        active: body.active !== false,
      },
    })
    return NextResponse.json({ promotion }, { status: 201 })
  } catch (error) {
    if (error instanceof PromotionError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "That discount code already exists for this studio." }, { status: 409 })
    }
    console.error("Failed to create promotion:", error)
    return NextResponse.json({ error: "Failed to create discount code" }, { status: 500 })
  }
}
