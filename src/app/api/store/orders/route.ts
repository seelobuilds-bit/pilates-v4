import { NextRequest, NextResponse } from "next/server"
import { OrderStatus } from "@prisma/client"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"

const FULFILLMENT_STATUSES = new Set<OrderStatus>([
  OrderStatus.PROCESSING,
  OrderStatus.SHIPPED,
  OrderStatus.DELIVERED,
])

export async function PATCH(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "storeEnabled", "Store")
  if (disabledResponse) return disabledResponse

  try {
    const body = await request.json().catch(() => null)
    const orderId = typeof body?.orderId === "string" ? body.orderId.trim() : ""
    const status = typeof body?.status === "string" ? body.status.trim().toUpperCase() : ""

    if (!orderId || !FULFILLMENT_STATUSES.has(status as OrderStatus)) {
      return NextResponse.json({ error: "Order and fulfillment status are required" }, { status: 400 })
    }

    const order = await db.merchOrder.findFirst({
      where: {
        id: orderId,
        store: { studioId: session.user.studioId },
      },
      select: {
        id: true,
        status: true,
        paymentStatus: true,
        items: {
          select: {
            id: true,
            quantity: true,
          },
        },
      },
    })

    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 })
    }

    if (order.paymentStatus !== "paid" && status !== OrderStatus.PROCESSING) {
      return NextResponse.json({ error: "Only paid orders can be marked shipped or delivered" }, { status: 400 })
    }

    const updated = await db.$transaction(async (tx) => {
      await tx.merchOrder.update({
        where: { id: order.id },
        data: { status: status as OrderStatus },
      })

      if (status === OrderStatus.DELIVERED) {
        await Promise.all(
          order.items.map((item) =>
            tx.merchOrderItem.update({
              where: { id: item.id },
              data: { fulfilledQuantity: item.quantity },
            })
          )
        )
      }

      return tx.merchOrder.findUniqueOrThrow({
        where: { id: order.id },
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
      })
    })

    return NextResponse.json({ order: updated })
  } catch (error) {
    console.error("Failed to update store order fulfillment:", error)
    return NextResponse.json({ error: "Failed to update order fulfillment" }, { status: 500 })
  }
}
