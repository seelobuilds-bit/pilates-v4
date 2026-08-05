export function requireSecureMobileCheckoutUrl(value: unknown) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("The studio did not return a checkout link.")
  }

  let checkoutUrl: URL
  try {
    checkoutUrl = new URL(value)
  } catch {
    throw new Error("The checkout link is not secure.")
  }

  if (
    checkoutUrl.protocol !== "https:" ||
    !checkoutUrl.hostname ||
    checkoutUrl.username ||
    checkoutUrl.password
  ) {
    throw new Error("The checkout link is not secure.")
  }
  return checkoutUrl
}
