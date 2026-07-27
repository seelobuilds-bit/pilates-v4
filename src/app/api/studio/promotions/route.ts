import { Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  PROMOTION_PURCHASE_TYPES,
  PromotionError,
  validatePromotionCode,
} from "@/lib/promotions"
import { getSession } from "@/lib/session"

function optionalPositiveInteger(value: unknown, label: string) {
  if (value === null || value === undefined || value === "") return null
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new PromotionError("INVALID_PROMOTION", `${label} must be a positive whole number.`)
  }
  return parsed
}

function optionalDate(value: unknown, label: string) {
  if (value === null || value === undefined || value === "") return null
  if (typeof value !== "string") throw new PromotionError("INVALID_PROMOTION", `${label} is invalid.`)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) throw new PromotionError("INVALID_PROMOTION", `${label} is invalid.`)
  return parsed
}

function normalizedStringIds(value: unknown) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((entry): entry is string => typeof entry === "string").map((entry) => entry.trim()).filter(Boolean))]
}

export async function GET() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const promotions = await db.promotion.findMany({
    where: { studioId: session.user.studioId },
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

    const name = typeof body.name === "string" ? body.name.trim() : ""
    if (!name || name.length > 120) {
      throw new PromotionError("INVALID_PROMOTION", "Promotion name is required and must be under 120 characters.")
    }
    const normalizedCode = validatePromotionCode(body.code)
    const discountType = body.discountType === "AMOUNT_OFF" ? "AMOUNT_OFF" : body.discountType === "PERCENT_OFF" ? "PERCENT_OFF" : null
    if (!discountType) throw new PromotionError("INVALID_PROMOTION", "Choose a percentage or fixed discount.")

    const currency = normalizeCurrencyCode(body.currency)
    const percentOff = discountType === "PERCENT_OFF" ? Number(body.percentOff) : null
    if (discountType === "PERCENT_OFF" && (!Number.isFinite(percentOff) || percentOff! <= 0 || percentOff! >= 100)) {
      throw new PromotionError("INVALID_PROMOTION", "Percentage discounts must be greater than 0 and less than 100.")
    }
    const amountOffMinor = discountType === "AMOUNT_OFF"
      ? toMinorCurrencyAmount(Number(body.amountOffMajor), currency)
      : null
    if (discountType === "AMOUNT_OFF" && (!amountOffMinor || amountOffMinor <= 0)) {
      throw new PromotionError("INVALID_PROMOTION", "Fixed discount amount must be greater than zero.")
    }
    const minimumSubtotalMinor = body.minimumSubtotalMajor === null || body.minimumSubtotalMajor === undefined || body.minimumSubtotalMajor === ""
      ? null
      : toMinorCurrencyAmount(Number(body.minimumSubtotalMajor), currency)
    if (minimumSubtotalMinor !== null && minimumSubtotalMinor <= 0) {
      throw new PromotionError("INVALID_PROMOTION", "Minimum spend must be greater than zero.")
    }

    const startsAt = optionalDate(body.startsAt, "Start date")
    const endsAt = optionalDate(body.endsAt, "End date")
    if (startsAt && endsAt && endsAt <= startsAt) {
      throw new PromotionError("INVALID_PROMOTION", "End date must be after the start date.")
    }
    const maxRedemptions = optionalPositiveInteger(body.maxRedemptions, "Total redemption limit")
    const maxRedemptionsPerClient = optionalPositiveInteger(body.maxRedemptionsPerClient, "Per-client limit") || 1
    const appliesTo = normalizedStringIds(body.appliesTo).filter((entry) =>
      PROMOTION_PURCHASE_TYPES.includes(entry as (typeof PROMOTION_PURCHASE_TYPES)[number])
    ) as Array<(typeof PROMOTION_PURCHASE_TYPES)[number]>
    if (appliesTo.length === 0) {
      throw new PromotionError("INVALID_PROMOTION", "Select at least one eligible purchase type.")
    }
    const locationIds = normalizedStringIds(body.locationIds)
    const classTypeIds = normalizedStringIds(body.classTypeIds)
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
        name,
        code: normalizedCode,
        normalizedCode,
        description: typeof body.description === "string" ? body.description.trim().slice(0, 500) || null : null,
        discountType,
        percentOff,
        amountOffMinor,
        currency: discountType === "AMOUNT_OFF" ? currency : null,
        minimumSubtotalMinor,
        active: body.active !== false,
        startsAt,
        endsAt,
        maxRedemptions,
        maxRedemptionsPerClient,
        newClientsOnly: body.newClientsOnly === true,
        appliesTo,
        locationIds,
        classTypeIds,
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
