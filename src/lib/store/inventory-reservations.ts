import { Prisma, PrismaClient } from "@prisma/client"

type DbLike = PrismaClient | Prisma.TransactionClient

export type StockReservationInput = {
  variantId?: string | null
  productId?: string | null
  variantName?: string | null
  quantity: number
  stockQuantity?: number | null
}

export type StockReservation = {
  variantId: string
  productId: string | null
  variantName: string
  quantity: number
  availableQuantity: number
}

export function buildStockReservations(items: StockReservationInput[]): StockReservation[] {
  const reservations = new Map<string, StockReservation>()

  for (const item of items) {
    if (!item.variantId || item.stockQuantity === null || item.stockQuantity === undefined) continue
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error("Inventory reservation quantity must be a positive whole number")
    }

    const existing = reservations.get(item.variantId)
    const nextQuantity = (existing?.quantity || 0) + item.quantity
    const availableQuantity = item.stockQuantity
    const variantName = item.variantName || "selected option"

    if (nextQuantity > availableQuantity) {
      throw new Error(`Only ${availableQuantity} ${variantName} available`)
    }

    reservations.set(item.variantId, {
      variantId: item.variantId,
      productId: item.productId || existing?.productId || null,
      variantName,
      quantity: nextQuantity,
      availableQuantity,
    })
  }

  return [...reservations.values()]
}

export async function refreshProductStockStates(dbClient: DbLike, productIds: Array<string | null | undefined>) {
  const uniqueProductIds = [...new Set(productIds.filter((id): id is string => Boolean(id)))]

  for (const productId of uniqueProductIds) {
    const variants = await dbClient.productVariant.findMany({
      where: { productId },
      select: { inStock: true },
    })

    await dbClient.product.update({
      where: { id: productId },
      data: {
        inStock: variants.some((variant) => variant.inStock),
      },
    })
  }
}

export async function reserveVariantStock(dbClient: DbLike, reservations: StockReservation[]) {
  for (const reservation of reservations) {
    const reserved = await dbClient.productVariant.updateMany({
      where: {
        id: reservation.variantId,
        inStock: true,
        stockQuantity: { gte: reservation.quantity },
      },
      data: {
        stockQuantity: { decrement: reservation.quantity },
      },
    })

    if (reserved.count !== 1) {
      throw new Error(`Only ${reservation.availableQuantity} ${reservation.variantName} available`)
    }

    await dbClient.productVariant.updateMany({
      where: {
        id: reservation.variantId,
        stockQuantity: { lte: 0 },
      },
      data: { inStock: false },
    })
  }

  await refreshProductStockStates(
    dbClient,
    reservations.map((reservation) => reservation.productId)
  )
}

export async function restoreVariantStock(dbClient: DbLike, reservations: StockReservation[]) {
  for (const reservation of reservations) {
    await dbClient.productVariant.update({
      where: { id: reservation.variantId },
      data: {
        stockQuantity: { increment: reservation.quantity },
        inStock: true,
      },
    })
  }

  await refreshProductStockStates(
    dbClient,
    reservations.map((reservation) => reservation.productId)
  )
}
