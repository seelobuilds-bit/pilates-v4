export function normalizeStockQuantityInput(value: unknown) {
  if (value === null || value === undefined || value === "") {
    return { ok: true as const, quantity: null }
  }

  if (typeof value === "string" && value.trim() === "") {
    return { ok: true as const, quantity: null }
  }

  const quantity = Number(value)
  if (!Number.isInteger(quantity) || quantity < 0) {
    return { ok: false as const, error: "Stock quantity must be a whole number of 0 or more" }
  }

  return { ok: true as const, quantity }
}

export function resolveInStockFromQuantity(input: {
  quantity: number | null
  requestedInStock?: unknown
  currentInStock?: boolean
}) {
  if (input.quantity !== null) return input.quantity > 0
  if (typeof input.requestedInStock === "boolean") return input.requestedInStock
  return input.currentInStock ?? true
}
