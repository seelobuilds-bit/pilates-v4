import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"

function buildAffiliateCode(input: string) {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 24)

  return `${slug || "link"}-${Math.random().toString(36).slice(2, 7)}`
}

async function resolveStoreContext() {
  const session = await getSession()
  if (!session?.user?.studioId || !["OWNER", "TEACHER"].includes(session.user.role)) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "storeEnabled", "Store")
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  const store = await db.studioStore.findUnique({
    where: { studioId: session.user.studioId },
  })

  if (!store) {
    return { error: NextResponse.json({ error: "Store not found" }, { status: 404 }) }
  }

  return {
    session,
    store,
  }
}

export async function GET() {
  const auth = await resolveStoreContext()
  if ("error" in auth) {
    return auth.error
  }

  const { session, store } = auth

  const where = {
    storeId: store.id,
    ...(session.user.role === "TEACHER" && session.user.teacherId ? { teacherId: session.user.teacherId } : {}),
  }

  const [links, products] = await Promise.all([
    db.studioStoreAffiliateLink.findMany({
      where,
      include: {
        teacher: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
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
    }),
    db.studioProduct.findMany({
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
      orderBy: {
        displayOrder: "asc",
      },
    }),
  ])

  const teachers =
    session.user.role === "OWNER" && session.user.studioId
      ? await db.teacher.findMany({
          where: { studioId: session.user.studioId, isActive: true },
          select: {
            id: true,
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
          orderBy: {
            user: {
              firstName: "asc",
            },
          },
        })
      : []

  return NextResponse.json({
    role: session.user.role,
    links: links.map((link) => ({
      id: link.id,
      title: link.title,
      affiliateCode: link.affiliateCode,
      destinationUrl: link.destinationUrl,
      isActive: link.isActive,
      createdAt: link.createdAt,
      updatedAt: link.updatedAt,
      teacher: {
        id: link.teacher.id,
        firstName: link.teacher.user.firstName,
        lastName: link.teacher.user.lastName,
      },
      product: link.studioProduct
        ? {
            id: link.studioProduct.id,
            name: link.studioProduct.customTitle || link.studioProduct.product.name,
          }
        : null,
    })),
    teachers: teachers.map((teacher) => ({
      id: teacher.id,
      firstName: teacher.user.firstName,
      lastName: teacher.user.lastName,
    })),
    products: products.map((product) => ({
      id: product.id,
      name: product.customTitle || product.product.name,
      category: product.product.category,
      brandName: product.product.brandName,
      isThirdPartyBrand: product.product.isThirdPartyBrand,
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await resolveStoreContext()
  if ("error" in auth) {
    return auth.error
  }

  try {
    const { session, store } = auth
    const body = await request.json()
    const studioProductId = String(body?.studioProductId || "").trim() || null
    const requestedTeacherId = String(body?.teacherId || "").trim() || null
    const title = String(body?.title || "").trim() || null
    const destinationUrl = String(body?.destinationUrl || "").trim()
    const affiliateCode = String(body?.affiliateCode || "").trim() || null

    if (!destinationUrl) {
      return NextResponse.json({ error: "Destination URL is required" }, { status: 400 })
    }

    const teacherId =
      session.user.role === "TEACHER"
        ? session.user.teacherId
        : requestedTeacherId

    if (!teacherId) {
      return NextResponse.json({ error: "Teacher is required" }, { status: 400 })
    }

    const [teacher, studioProduct] = await Promise.all([
      db.teacher.findFirst({
        where: {
          id: teacherId,
          studioId: session.user.studioId!,
        },
      }),
      studioProductId
        ? db.studioProduct.findFirst({
            where: {
              id: studioProductId,
              storeId: store.id,
            },
          })
        : Promise.resolve(null),
    ])

    if (!teacher) {
      return NextResponse.json({ error: "Teacher not found" }, { status: 404 })
    }

    if (studioProductId && !studioProduct) {
      return NextResponse.json({ error: "Store product not found" }, { status: 404 })
    }

    const link = await db.studioStoreAffiliateLink.create({
      data: {
        storeId: store.id,
        teacherId,
        studioProductId: studioProductId || null,
        title,
        destinationUrl,
        affiliateCode: affiliateCode || buildAffiliateCode(title || destinationUrl),
        platform: "TIKTOK_SHOP",
        metadata: {
          createdByRole: session.user.role,
        },
      },
    })

    return NextResponse.json({ link })
  } catch (error) {
    console.error("Failed to create affiliate link:", error)
    return NextResponse.json({ error: "Failed to create affiliate link" }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await resolveStoreContext()
  if ("error" in auth) {
    return auth.error
  }

  try {
    const { session, store } = auth
    const body = await request.json()
    const affiliateLinkId = String(body?.affiliateLinkId || "").trim()

    if (!affiliateLinkId) {
      return NextResponse.json({ error: "Affiliate link is required" }, { status: 400 })
    }

    const link = await db.studioStoreAffiliateLink.findFirst({
      where: {
        id: affiliateLinkId,
        storeId: store.id,
        ...(session.user.role === "TEACHER" && session.user.teacherId ? { teacherId: session.user.teacherId } : {}),
      },
    })

    if (!link) {
      return NextResponse.json({ error: "Affiliate link not found" }, { status: 404 })
    }

    const updated = await db.studioStoreAffiliateLink.update({
      where: { id: link.id },
      data: {
        ...(body.title !== undefined ? { title: String(body.title || "").trim() || null } : {}),
        ...(body.destinationUrl !== undefined ? { destinationUrl: String(body.destinationUrl || "").trim() } : {}),
        ...(body.isActive !== undefined ? { isActive: Boolean(body.isActive) } : {}),
      },
    })

    return NextResponse.json({ link: updated })
  } catch (error) {
    console.error("Failed to update affiliate link:", error)
    return NextResponse.json({ error: "Failed to update affiliate link" }, { status: 500 })
  }
}
