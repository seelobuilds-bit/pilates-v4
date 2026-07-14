import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import {
  resolveConfiguredStoreCurrency,
  storePaymentRoutingStudioSelect,
  tryResolveStorePaymentRoute,
} from "@/lib/store-payment-routing"

const storeInclude = {
  products: {
    include: {
      product: {
        include: {
          variants: true,
        },
      },
      variants: {
        include: {
          variant: true,
        },
      },
    },
    orderBy: { displayOrder: "asc" as const },
  },
  connections: {
    orderBy: { updatedAt: "desc" as const },
  },
  affiliateLinks: {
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
    orderBy: { updatedAt: "desc" as const },
  },
  sampleOrders: {
    orderBy: { createdAt: "desc" as const },
    take: 5,
  },
  orders: {
    orderBy: { createdAt: "desc" as const },
    take: 10,
    include: {
      items: true,
      client: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
        },
      },
      initiatedByUser: {
        select: {
          firstName: true,
          lastName: true,
        },
      },
    },
  },
}

// GET - Get studio's store settings and products
export async function GET() {
  const session = await getSession()

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "storeEnabled", "Store")
  if (disabledResponse) return disabledResponse

  try {
    // Get or create store
    let store = await db.studioStore.findUnique({
      where: { studioId: session.user.studioId },
      include: storeInclude,
    })

    if (!store) {
      // Create store if doesn't exist
      const studio = await db.studio.findUnique({
        where: { id: session.user.studioId },
        select: { name: true, primaryColor: true }
      })

      await db.studioStore.create({
        data: {
          studioId: session.user.studioId,
          storeName: `${studio?.name} Shop`,
          isEnabled: false
        }
      })

      store = await db.studioStore.findUnique({
        where: { studioId: session.user.studioId },
        include: storeInclude,
      })
    }

    if (!store) {
      return NextResponse.json({ error: "Failed to initialize store" }, { status: 500 })
    }

    // Get studio subdomain for preview link
    const studio = await db.studio.findUnique({
      where: { id: session.user.studioId },
      select: {
        ...storePaymentRoutingStudioSelect,
        primaryColor: true,
      },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }
    const paymentRouting = await tryResolveStorePaymentRoute(studio)
    const currency =
      paymentRouting.route?.summary.currency || resolveConfiguredStoreCurrency(studio)

    // Get stats
    const paidOrderRevenue = await db.merchOrder.aggregate({
      where: { storeId: store.id, paymentStatus: "paid" },
      _sum: { total: true },
    })
    const stats = {
      totalProducts: store.products.length,
      activeProducts: store.products.filter(p => p.isActive).length,
      pendingOrders: store.orders.filter(o => o.status === "PENDING" || o.status === "PROCESSING").length,
      totalRevenue: paidOrderRevenue._sum.total || 0
    }

    return NextResponse.json({
      store,
      stats,
      subdomain: studio.subdomain,
      studioPrimaryColor: studio.primaryColor || null,
      currency,
      paymentRouting: {
        provider: paymentRouting.route?.provider || studio.paymentProvider,
        ready: paymentRouting.route?.summary.chargesEnabled === true,
        route: paymentRouting.route?.summary || null,
        error: paymentRouting.error,
      },
    })
  } catch (error) {
    console.error("Failed to fetch store:", error)
    return NextResponse.json({ error: "Failed to fetch store" }, { status: 500 })
  }
}

// POST - Update store settings
export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "storeEnabled", "Store")
  if (disabledResponse) return disabledResponse

  try {
    const body = await request.json()
    const {
      isEnabled,
      showOnBookingEmbed,
      storeName,
      storeDescription,
      logoUrl,
      bannerUrl,
      accentColor,
      freeShippingThreshold,
      flatShippingRate,
      returnPolicy,
      shippingInfo
    } = body

    const store = await db.studioStore.upsert({
      where: { studioId: session.user.studioId },
      update: {
        isEnabled,
        showOnBookingEmbed,
        storeName,
        storeDescription,
        logoUrl,
        bannerUrl,
        accentColor,
        freeShippingThreshold,
        flatShippingRate,
        returnPolicy,
        shippingInfo
      },
      create: {
        studioId: session.user.studioId,
        isEnabled: isEnabled ?? false,
        showOnBookingEmbed: showOnBookingEmbed ?? false,
        storeName,
        storeDescription,
        logoUrl,
        bannerUrl,
        accentColor,
        freeShippingThreshold,
        flatShippingRate,
        returnPolicy,
        shippingInfo
      }
    })

    return NextResponse.json(store)
  } catch (error) {
    console.error("Failed to update store:", error)
    return NextResponse.json({ error: "Failed to update store" }, { status: 500 })
  }
}






