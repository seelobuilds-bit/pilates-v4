export function ryftPaymentSessionPaymentMethodDetails(
  paymentMethod: unknown
): { id: string | null; stored: boolean | null } {
  if (!paymentMethod || typeof paymentMethod !== "object" || Array.isArray(paymentMethod)) {
    return { id: null, stored: null }
  }

  const tokenizedDetails = (paymentMethod as Record<string, unknown>).tokenizedDetails
  if (
    tokenizedDetails &&
    typeof tokenizedDetails === "object" &&
    !Array.isArray(tokenizedDetails) &&
    typeof (tokenizedDetails as Record<string, unknown>).id === "string"
  ) {
    const id = (tokenizedDetails as Record<string, unknown>).id as string
    const stored = (tokenizedDetails as Record<string, unknown>).stored
    return {
      id: id.trim() || null,
      stored: typeof stored === "boolean" ? stored : null,
    }
  }

  // Retain compatibility with early sandbox fixtures that exposed the token
  // directly while preferring Ryft's documented tokenizedDetails.id shape.
  const directId = (paymentMethod as Record<string, unknown>).id
  return {
    id: typeof directId === "string" && directId.trim() ? directId.trim() : null,
    stored: null,
  }
}

export function ryftPaymentSessionPaymentMethodId(paymentMethod: unknown): string | null {
  return ryftPaymentSessionPaymentMethodDetails(paymentMethod).id
}
