import assert from "node:assert/strict"
import { buildStockReservations, reserveVariantStock } from "../../src/lib/store/inventory-reservations"

function testAggregatesDuplicateVariants() {
  const reservations = buildStockReservations([
    { variantId: "variant-a", productId: "product-a", variantName: "Small", quantity: 1, stockQuantity: 3 },
    { variantId: "variant-a", productId: "product-a", variantName: "Small", quantity: 2, stockQuantity: 3 },
    { variantId: "variant-b", productId: "product-b", variantName: "Large", quantity: 1, stockQuantity: null },
  ])

  assert.deepEqual(reservations, [
    {
      variantId: "variant-a",
      productId: "product-a",
      variantName: "Small",
      quantity: 3,
      availableQuantity: 3,
    },
  ])
}

function testRejectsOversellAfterAggregation() {
  assert.throws(
    () =>
      buildStockReservations([
        { variantId: "variant-a", productId: "product-a", variantName: "Small", quantity: 2, stockQuantity: 3 },
        { variantId: "variant-a", productId: "product-a", variantName: "Small", quantity: 2, stockQuantity: 3 },
      ]),
    /Only 3 Small available/
  )
}

function testRejectsInvalidQuantities() {
  assert.throws(
    () => buildStockReservations([{ variantId: "variant-a", quantity: 0, stockQuantity: 3 }]),
    /positive whole number/
  )
  assert.throws(
    () => buildStockReservations([{ variantId: "variant-a", quantity: 1.5, stockQuantity: 3 }]),
    /positive whole number/
  )
}

function testSkipsUntrackedInventory() {
  assert.deepEqual(
    buildStockReservations([
      { variantId: "variant-a", productId: "product-a", quantity: 5, stockQuantity: null },
      { variantId: null, productId: "product-a", quantity: 5, stockQuantity: 2 },
    ]),
    []
  )
}

async function testReserveDoesNotMarkRestockedVariantOutOfStock() {
  const calls: Array<{ where: unknown; data: unknown }> = []
  const fakeDb = {
    productVariant: {
      updateMany: async (args: { where: unknown; data: unknown }) => {
        calls.push(args)
        return { count: 1 }
      },
      findMany: async () => [{ inStock: true }],
    },
    product: {
      update: async () => ({}),
    },
  }

  await reserveVariantStock(fakeDb as never, [
    {
      variantId: "variant-a",
      productId: "product-a",
      variantName: "Small",
      quantity: 2,
      availableQuantity: 2,
    },
  ])

  assert.deepEqual(calls, [
    {
      where: {
        id: "variant-a",
        inStock: true,
        stockQuantity: { gte: 2 },
      },
      data: {
        stockQuantity: { decrement: 2 },
      },
    },
    {
      where: {
        id: "variant-a",
        stockQuantity: { lte: 0 },
      },
      data: { inStock: false },
    },
  ])
}

async function main() {
  testAggregatesDuplicateVariants()
  testRejectsOversellAfterAggregation()
  testRejectsInvalidQuantities()
  testSkipsUntrackedInventory()
  await testReserveDoesNotMarkRestockedVariantOutOfStock()

  console.log("store-inventory-reservations-logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
