import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getDemoStudioId } from "@/lib/demo-studio"

async function resolveDemoStore(clientId: string) {
  const studioId = await getDemoStudioId()
  if (!studioId) {
    return { error: NextResponse.json({ error: "Demo studio not configured" }, { status: 404 }) } as const
  }

  const client = await db.client.findFirst({
    where: {
      id: clientId,
      studioId,
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
    },
  })

  if (!client) {
    return { error: NextResponse.json({ error: "Client not found" }, { status: 404 }) } as const
  }

  const [studio, store] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: { id: true, name: true },
    }),
    db.studioStore.findUnique({
      where: { studioId },
      select: {
        id: true,
        isEnabled: true,
        storeName: true,
        storeDescription: true,
        accentColor: true,
        showOnBookingEmbed: true,
      },
    }),
  ])

  if (!studio || !store) {
    return { error: NextResponse.json({ error: "Demo store not configured" }, { status: 404 }) } as const
  }

  return { studioId, studio, store, client } as const
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const { clientId } = await params
    const access = await resolveDemoStore(clientId)
    if ("error" in access) return access.error

    const [products, recentOrders] = await Promise.all([
      db.studioProduct.findMany({
        where: {
          storeId: access.store.id,
          isActive: true,
        },
        select: {
          id: true,
          price: true,
          compareAtPrice: true,
          customTitle: true,
          customDescription: true,
          product: {
            select: {
              id: true,
              name: true,
              category: true,
              brandName: true,
              images: true,
              inStock: true,
            },
          },
          variants: {
            where: { isActive: true },
            select: {
              id: true,
              price: true,
              variant: {
                select: {
                  id: true,
                  name: true,
                  size: true,
                  color: true,
                  inStock: true,
                },
              },
            },
            orderBy: {
              variant: { name: "asc" },
            },
          },
        },
        orderBy: [{ displayOrder: "asc" }, { createdAt: "desc" }],
        take: 50,
      }),
      db.merchOrder.findMany({
        where: {
          storeId: access.store.id,
          clientId,
        },
        select: {
          id: true,
          orderNumber: true,
          paymentStatus: true,
          paymentMethod: true,
          status: true,
          total: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
    ])

    return NextResponse.json({
      store: {
        id: access.store.id,
        isEnabled: access.store.isEnabled,
        storeName: access.store.storeName || `${access.studio.name} Shop`,
        storeDescription: access.store.storeDescription,
        accentColor: access.store.accentColor,
        showOnBookingEmbed: access.store.showOnBookingEmbed,
      },
      products,
      recentOrders,
    })
  } catch (error) {
    console.error("Failed to load demo client store purchases:", error)
    return NextResponse.json({ error: "Failed to load demo store purchases" }, { status: 500 })
  }
}

export async function POST() {
  return NextResponse.json(
    { error: "Demo purchases are read-only. Use the live studio flow to create a purchase." },
    { status: 403 }
  )
}
