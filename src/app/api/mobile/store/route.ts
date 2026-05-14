import { Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { resolveMobileTokenContext } from "@/lib/mobile-auth-context"
import { fetchStudioBrandingSummary, toMobileStudioSummary } from "@/lib/studio-read-models"

export async function GET(request: NextRequest) {
  try {
    const auth = resolveMobileTokenContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const decoded = auth.decoded

    if (!["OWNER", "TEACHER", "CLIENT"].includes(decoded.role)) {
      return NextResponse.json({ error: "Store is available for studio accounts only" }, { status: 403 })
    }
    const isClient = decoded.role === "CLIENT"

    const studio = await fetchStudioBrandingSummary(decoded.studioId)
    if (!studio || studio.subdomain !== decoded.studioSubdomain) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const disabledResponse = await requireStudioFeatureGate(studio.id, "storeEnabled", "Store")
    if (disabledResponse) return disabledResponse

    const studioSummary = toMobileStudioSummary(studio)

    const search = String(request.nextUrl.searchParams.get("search") || "").trim()
    const status = String(request.nextUrl.searchParams.get("status") || "active").toLowerCase() === "all" ? "all" : "active"

    const store = await db.studioStore.findUnique({
      where: { studioId: studio.id },
      select: {
        id: true,
        isEnabled: true,
        showOnBookingEmbed: true,
        storeName: true,
        storeDescription: true,
        accentColor: true,
        connections: {
          orderBy: { updatedAt: "desc" },
        },
      },
    })

    if (!store || (isClient && !store.isEnabled)) {
      return NextResponse.json({
        role: decoded.role,
        studio: studioSummary,
        subdomain: studio.subdomain,
        filters: { search, status },
        store: {
          isEnabled: false,
          showOnBookingEmbed: false,
          storeName: `${studio.name} Shop`,
          storeDescription: null,
          accentColor: null,
          connections: [],
          products: [],
          orders: [],
          sampleOrders: [],
        },
        affiliateArea: {
          platform: "TIKTOK_SHOP",
          links: [],
          availableProducts: [],
        },
        stats: {
          totalProducts: 0,
          activeProducts: 0,
          pendingOrders: 0,
          totalRevenue: 0,
        },
      })
    }

    const productWhere: Prisma.StudioProductWhereInput = {
      storeId: store.id,
      ...(status === "active" || isClient ? { isActive: true } : {}),
      ...(search
        ? {
            OR: [
              { customTitle: { contains: search, mode: "insensitive" } },
              { product: { name: { contains: search, mode: "insensitive" } } },
            ],
          }
        : {}),
    }

    const [products, orders, sampleOrders, totalProducts, activeProducts, pendingOrders, revenue] = await Promise.all([
      db.studioProduct.findMany({
        where: productWhere,
        select: {
          id: true,
          price: true,
          compareAtPrice: true,
          isActive: true,
          hasCustomLogo: true,
          customTitle: true,
          displayOrder: true,
          product: {
            select: {
              id: true,
              name: true,
              category: true,
              brandName: true,
              isThirdPartyBrand: true,
              images: true,
              suggestedRetail: true,
              inStock: true,
            },
          },
        },
        orderBy: [{ displayOrder: "asc" }, { createdAt: "desc" }],
        take: 250,
      }),
      isClient
        ? Promise.resolve([])
        : db.merchOrder.findMany({
            where: { storeId: store.id },
            select: {
              id: true,
              orderNumber: true,
              status: true,
              paymentStatus: true,
              total: true,
              customerName: true,
              createdAt: true,
            },
            orderBy: { createdAt: "desc" },
            take: 12,
          }),
      isClient
        ? Promise.resolve([])
        : db.sampleOrder.findMany({
            where: { storeId: store.id },
            select: {
              id: true,
              status: true,
              total: true,
              createdAt: true,
            },
            orderBy: { createdAt: "desc" },
            take: 8,
          }),
      db.studioProduct.count({
        where: { storeId: store.id, ...(isClient ? { isActive: true } : {}) },
      }),
      db.studioProduct.count({
        where: { storeId: store.id, isActive: true },
      }),
      isClient
        ? Promise.resolve(0)
        : db.merchOrder.count({
            where: { storeId: store.id, status: { in: ["PENDING", "PROCESSING"] } },
          }),
      isClient
        ? Promise.resolve({ _sum: { total: 0 } })
        : db.merchOrder.aggregate({
            where: { storeId: store.id, paymentStatus: "paid" },
            _sum: { total: true },
          }),
    ])

    const affiliateLinks = isClient
      ? []
      : await db.studioStoreAffiliateLink.findMany({
          where: {
            storeId: store.id,
            ...(decoded.role === "TEACHER" && decoded.teacherId ? { teacherId: decoded.teacherId } : {}),
          },
          select: {
            id: true,
            title: true,
            affiliateCode: true,
            destinationUrl: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
            studioProduct: {
              select: {
                id: true,
                customTitle: true,
                product: {
                  select: {
                    name: true,
                  },
                },
              },
            },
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
          },
          orderBy: { updatedAt: "desc" },
          take: 100,
        })

    return NextResponse.json({
      role: decoded.role,
      studio: studioSummary,
      subdomain: studio.subdomain,
      filters: { search, status },
      store: {
        isEnabled: store.isEnabled,
        showOnBookingEmbed: store.showOnBookingEmbed,
        storeName: store.storeName || `${studio.name} Shop`,
        storeDescription: store.storeDescription,
        accentColor: store.accentColor,
        connections: isClient
          ? []
          : store.connections.map((connection) => ({
              id: connection.id,
              platform: connection.platform,
              status: connection.status,
              displayName: connection.displayName,
              externalAccountId: connection.externalAccountId,
              metadata: connection.metadata,
              updatedAt: connection.updatedAt.toISOString(),
            })),
        products: products.map((product) => ({
          id: product.id,
          price: product.price,
          compareAtPrice: product.compareAtPrice,
          isActive: product.isActive,
          hasCustomLogo: product.hasCustomLogo,
          customTitle: product.customTitle,
          displayOrder: product.displayOrder,
          product: {
            id: product.product.id,
            name: product.product.name,
            category: product.product.category,
            brandName: product.product.brandName,
            isThirdPartyBrand: product.product.isThirdPartyBrand,
            images: product.product.images || [],
            suggestedRetail: product.product.suggestedRetail,
            inStock: product.product.inStock,
          },
        })),
        orders: orders.map((order) => ({
          id: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          paymentStatus: order.paymentStatus,
          total: order.total,
          customerName: order.customerName,
          createdAt: order.createdAt.toISOString(),
        })),
        sampleOrders: sampleOrders.map((order) => ({
          id: order.id,
          status: order.status,
          total: order.total,
          createdAt: order.createdAt.toISOString(),
        })),
      },
      affiliateArea: {
        platform: "TIKTOK_SHOP",
        links: affiliateLinks.map((link) => ({
          id: link.id,
          title: link.title,
          affiliateCode: link.affiliateCode,
          destinationUrl: link.destinationUrl,
          isActive: link.isActive,
          createdAt: link.createdAt.toISOString(),
          updatedAt: link.updatedAt.toISOString(),
          teacher: {
            firstName: link.teacher.user.firstName,
            lastName: link.teacher.user.lastName,
          },
          studioProduct: link.studioProduct
            ? {
                id: link.studioProduct.id,
                name: link.studioProduct.customTitle || link.studioProduct.product.name,
              }
            : null,
        })),
        availableProducts: isClient
          ? []
          : products.map((product) => ({
              id: product.id,
              name: product.customTitle || product.product.name,
              category: product.product.category,
              brandName: product.product.brandName,
              isThirdPartyBrand: product.product.isThirdPartyBrand,
            })),
      },
      stats: {
        totalProducts,
        activeProducts,
        pendingOrders,
        totalRevenue: revenue._sum.total || 0,
      },
    })
  } catch (error) {
    console.error("Mobile store error:", error)
    return NextResponse.json({ error: "Failed to load store" }, { status: 500 })
  }
}
