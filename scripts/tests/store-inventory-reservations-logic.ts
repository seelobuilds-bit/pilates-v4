import assert from "node:assert/strict"
import { buildStockReservations } from "../../src/lib/store/inventory-reservations"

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

testAggregatesDuplicateVariants()
testRejectsOversellAfterAggregation()
testRejectsInvalidQuantities()
testSkipsUntrackedInventory()

console.log("store-inventory-reservations-logic passed")
