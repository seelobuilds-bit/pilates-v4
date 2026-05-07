import { Prisma, ProductCategory } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"

// GET - Fetch product catalog (available to all studio owners)
export async function GET(request: NextRequest) {
  const session = await getSession()
  const { searchParams } = new URL(request.url)
  
  const rawCategory = searchParams.get("category")
  const search = searchParams.get("search")
  const featured = searchParams.get("featured")

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "storeEnabled", "Store")
  if (disabledResponse) return disabledResponse

  try {
    const studioCatalogScope: Prisma.ProductWhereInput = {
      OR: [
        { createdByStudioId: null },
        { createdByStudioId: session.user.studioId },
      ],
    }

    const where: Prisma.ProductWhereInput = {
      status: "ACTIVE",
      AND: [studioCatalogScope],
    }

    if (rawCategory && Object.values(ProductCategory).includes(rawCategory as ProductCategory)) {
      where.category = rawCategory as ProductCategory
    }

    if (featured === "true") {
      where.isFeatured = true
    }

    if (search) {
      where.AND = [
        studioCatalogScope,
        {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
          ],
        },
      ]
    }

    const products = await db.product.findMany({
      where,
      include: {
        variants: {
          where: { inStock: true },
          orderBy: { name: "asc" }
        },
        _count: {
          select: { studioProducts: true }
        }
      },
      orderBy: [
        { isFeatured: "desc" },
        { name: "asc" }
      ]
    })

    // Get categories for filtering
    const categories = await db.product.groupBy({
      by: ["category"],
      where: {
        status: "ACTIVE",
        ...studioCatalogScope,
      },
      _count: { id: true }
    })

    return NextResponse.json({
      products,
      categories: categories.map(c => ({
        name: c.category,
        count: c._count.id
      }))
    })
  } catch (error) {
    console.error("Failed to fetch catalog:", error)
    return NextResponse.json({ error: "Failed to fetch catalog" }, { status: 500 })
  }
}

// POST - Add product to catalog (HQ only)
export async function POST(request: NextRequest) {
  const session = await getSession()

  if (session?.user?.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json()
    const {
      name,
      description,
      shortDescription,
      category,
      subcategory,
      brandName,
      isThirdPartyBrand,
      baseCost,
      suggestedRetail,
      images,
      canAddLogo,
      logoPlacement,
      weight,
      dimensions,
      materials,
      careInstructions,
      variants
    } = body

    // Generate slug
    const baseSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")
    let slug = baseSlug
    let counter = 1
    while (await db.product.findUnique({ where: { slug } })) {
      slug = `${baseSlug}-${counter}`
      counter++
    }

    const product = await db.product.create({
      data: {
        name,
        slug,
        description,
        shortDescription,
        category,
        subcategory,
        brandName,
        isThirdPartyBrand: isThirdPartyBrand ?? false,
        baseCost,
        suggestedRetail,
        images: images || [],
        canAddLogo: canAddLogo ?? true,
        logoPlacement: logoPlacement || [],
        weight,
        dimensions,
        materials,
        careInstructions,
        variants: {
          create: variants?.map((v: { name: string; size?: string; color?: string; colorHex?: string; priceAdjustment?: number }) => ({
            sku: `${slug}-${v.name.toLowerCase().replace(/\s+/g, "-")}`,
            name: v.name,
            size: v.size,
            color: v.color,
            colorHex: v.colorHex,
            priceAdjustment: v.priceAdjustment || 0
          })) || []
        }
      },
      include: {
        variants: true
      }
    })

    return NextResponse.json(product)
  } catch (error) {
    console.error("Failed to create product:", error)
    return NextResponse.json({ error: "Failed to create product" }, { status: 500 })
  }
}











