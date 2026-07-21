export const MAX_SINGLE_CREDIT_PURCHASE_QUANTITY = 20

export function parseSingleCreditPurchaseQuantity(value: unknown) {
  if (value === undefined || value === null || value === "") return 1
  const quantity = Number(value)
  if (
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_SINGLE_CREDIT_PURCHASE_QUANTITY
  ) {
    throw new Error(
      `Choose between 1 and ${MAX_SINGLE_CREDIT_PURCHASE_QUANTITY} class credits`
    )
  }
  return quantity
}

export function singleCreditPurchaseLabel(quantity: number) {
  return quantity === 1 ? "Single Class Credit" : `${quantity} Class Credits`
}
