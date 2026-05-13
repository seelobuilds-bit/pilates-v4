import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientToken } from "@/lib/client-auth"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  const { subdomain } = await params

  try {
    const studio = await db.studio.findUnique({
      where: { subdomain }
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientToken(subdomain)
    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const client = await db.client.findUnique({
      where: { id: decoded.clientId }
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    // Get client's merch orders
    const orders = await db.merchOrder.findMany({
      where: {
        clientId: client.id,
        store: {
          studioId: studio.id,
        },
      },
      include: {
        items: true,
        payment: {
          select: {
            currency: true,
          },
        },
      },
      orderBy: { createdAt: "desc" }
    })

    const formattedOrders = orders.map((order) => ({
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      totalAmount: order.total,
      currency: order.payment?.currency || studio.stripeCurrency || "usd",
      createdAt: order.createdAt,
      items: order.items.map((item) => ({
        quantity: item.quantity,
        product: {
          name: item.productName,
        },
      })),
    }))

    return NextResponse.json({ orders: formattedOrders })
  } catch (error) {
    console.error("Failed to fetch orders:", error)
    return NextResponse.json({ error: "Failed to fetch orders" }, { status: 500 })
  }
}











