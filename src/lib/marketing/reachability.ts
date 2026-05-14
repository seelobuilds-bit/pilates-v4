export type MarketingChannel = "EMAIL" | "SMS"

export type MarketingReachabilityClient = {
  email?: string | null
  phone?: string | null
  isActive?: boolean | null
  marketingEmailOptIn?: boolean | null
  marketingSmsOptIn?: boolean | null
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function canReachMarketingClient(channel: MarketingChannel, client: MarketingReachabilityClient) {
  if (client.isActive === false) return false

  if (channel === "EMAIL") {
    return client.marketingEmailOptIn === true && EMAIL_PATTERN.test(client.email?.trim() || "")
  }

  return client.marketingSmsOptIn === true && Boolean(client.phone?.trim())
}

export function marketingReachabilityWhere(channel: MarketingChannel) {
  if (channel === "EMAIL") {
    return { email: { not: "" }, marketingEmailOptIn: true }
  }

  return { phone: { not: null }, marketingSmsOptIn: true }
}
