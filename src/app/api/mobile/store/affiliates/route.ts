import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"

function buildAffiliateCode(input: string) {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 24)

  return `${slug || "link"}-${Math.random().toString(36).slice(2, 7)}`
}

async function resolveAffiliateContext(request: NextRequest) {
  const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
  if (!auth.ok) {
    if (auth.reason === "missing_token") {
      return { error: NextResponse.json({ error: "Missing bearer token" }, { status: 401 }) }
    }
    if (auth.reason === "invalid_token") {
      return { error: NextResponse.json({ error: "Invalid token" }, { status: 401 }) }
    }
    return { error: NextResponse.json({ error: "Studio not found" }, { status: 401 }) }
  }

  if (!["OWNER", "TEACHER"].includes(auth.decoded.role)) {
    return { error: NextResponse.json({ error: "Store affiliates are available for studio team accounts only" }, { status: 403 }) }
  }

  const disabledResponse = await requireStudioFeatureGate(auth.studio.id, "storeEnabled", "Store")
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  const store = await db.studioStore.findUnique({
    where: { studioId: auth.studio.id },
  })

  if (!store) {
    return { error: NextResponse.json({ error: "Store not found" }, { status: 404 }) }
  }

  return {
    auth,
    store,
  }
}

export async function GET(request: NextRequest) {
  const context = await resolveAffiliateContext(request)
  if ("error" in context) {
    return context.error
  }

  const { auth, store } = context
  const links = await db.studioStoreAffiliateLink.findMany({
    where: {
      storeId: store.id,
      ...(auth.decoded.role === "TEACHER" && auth.decoded.teacherId ? { teacherId: auth.decoded.teacherId } : {}),
    },
    include: {
      studioProduct: {
        include: {
          product: {
            select: {
              name: true,
            },
          },
        },
      },
    },
    orderBy: { updatedAt: "desc" },
  })

  const availableProducts = await db.studioProduct.findMany({
    where: {
      storeId: store.id,
      isActive: true,
    },
    select: {
      id: true,
      customTitle: true,
      product: {
        select: {
          name: true,
          category: true,
          brandName: true,
          isThirdPartyBrand: true,
        },
      },
    },
    orderBy: { displayOrder: "asc" },
  })

  return NextResponse.json({
    role: auth.decoded.role,
    links: links.map((link) => ({
      id: link.id,
      title: link.title,
      affiliateCode: link.affiliateCode,
      destinationUrl: link.destinationUrl,
      isActive: link.isActive,
      createdAt: link.createdAt.toISOString(),
      updatedAt: link.updatedAt.toISOString(),
      studioProduct: link.studioProduct
        ? {
            id: link.studioProduct.id,
            name: link.studioProduct.customTitle || link.studioProduct.product.name,
          }
        : null,
    })),
    availableProducts: availableProducts.map((product) => ({
      id: product.id,
      name: product.customTitle || product.product.name,
      category: product.product.category,
      brandName: product.product.brandName,
      isThirdPartyBrand: product.product.isThirdPartyBrand,
    })),
  })
}

export async function POST(request: NextRequest) {
  const context = await resolveAffiliateContext(request)
  if ("error" in context) {
    return context.error
  }

  const { auth, store } = context

  try {
    const body = await request.json()
    const studioProductId = String(body?.studioProductId || "").trim() || null
    const title = String(body?.title || "").trim() || null
    const destinationUrl = String(body?.destinationUrl || "").trim()
    const affiliateCode = String(body?.affiliateCode || "").trim() || null

    if (auth.decoded.role !== "TEACHER" || !auth.decoded.teacherId) {
      return NextResponse.json({ error: "Only teachers can create affiliate links here" }, { status: 403 })
    }

    if (!destinationUrl) {
      return NextResponse.json({ error: "Destination URL is required" }, { status: 400 })
    }

    if (studioProductId) {
      const studioProduct = await db.studioProduct.findFirst({
        where: {
          id: studioProductId,
          storeId: store.id,
          isActive: true,
        },
      })

      if (!studioProduct) {
        return NextResponse.json({ error: "Store product not found" }, { status: 404 })
      }
    }

    const link = await db.studioStoreAffiliateLink.create({
      data: {
        storeId: store.id,
        teacherId: auth.decoded.teacherId,
        studioProductId: studioProductId || null,
        title,
        destinationUrl,
        affiliateCode: affiliateCode || buildAffiliateCode(title || destinationUrl),
        platform: "TIKTOK_SHOP",
        metadata: {
          createdFrom: "mobile_store",
        },
      },
    })

    return NextResponse.json({ link })
  } catch (error) {
    console.error("Mobile affiliate link create error:", error)
    return NextResponse.json({ error: "Failed to create affiliate link" }, { status: 500 })
  }
}
