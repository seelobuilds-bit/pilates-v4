export type MarketingChannel = "EMAIL" | "SMS"

export type MarketingReachabilityClient = {
  email?: string | null
  phone?: string | null
  isActive?: boolean | null
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function canReachMarketingClient(channel: MarketingChannel, client: MarketingReachabilityClient) {
  if (client.isActive === false) return false

  if (channel === "EMAIL") {
    return EMAIL_PATTERN.test(client.email?.trim() || "")
  }

  return Boolean(client.phone?.trim())
}

export function marketingReachabilityWhere(channel: MarketingChannel) {
  if (channel === "EMAIL") {
    return { email: { not: "" } }
  }

  return { phone: { not: null } }
}
