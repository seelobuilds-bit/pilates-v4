import type Stripe from "stripe"

export type StripeWalletDomainStatus = {
  domain: string
  registered: boolean
  enabled: boolean
  applePayActive: boolean
  googlePayActive: boolean
}

function normalizedDomainCandidate(value: string | null | undefined) {
  const trimmed = String(value || "").trim()
  if (!trimmed) return null

  try {
    const url = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`)
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "")
    if (
      !hostname ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.includes("*") ||
      !hostname.includes(".")
    ) {
      return null
    }
    return hostname
  } catch {
    return null
  }
}

export function resolveExpectedBackupWalletDomains(requestOrigin?: string | null) {
  const configured = String(process.env.STRIPE_BACKUP_PAYMENT_METHOD_DOMAINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
  const candidates = [
    ...configured,
    process.env.NEXTAUTH_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_BASE_URL,
    requestOrigin,
  ]
  const domains = candidates
    .map(normalizedDomainCandidate)
    .filter((domain): domain is string => Boolean(domain))

  return Array.from(new Set(domains)).sort()
}

export function summarizeStripeWalletDomains(
  expectedDomains: readonly string[],
  registeredDomains: ReadonlyArray<
    Pick<
      Stripe.PaymentMethodDomain,
      "domain_name" | "enabled" | "apple_pay" | "google_pay"
    >
  >
) {
  const registeredByDomain = new Map(
    registeredDomains.map((domain) => [domain.domain_name.toLowerCase(), domain])
  )
  const domains: StripeWalletDomainStatus[] = expectedDomains.map((expectedDomain) => {
    const registered = registeredByDomain.get(expectedDomain.toLowerCase())
    return {
      domain: expectedDomain,
      registered: Boolean(registered),
      enabled: registered?.enabled === true,
      applePayActive:
        registered?.enabled === true && registered.apple_pay.status === "active",
      googlePayActive:
        registered?.enabled === true && registered.google_pay.status === "active",
    }
  })

  return {
    ready:
      domains.length > 0 &&
      domains.every((domain) => domain.registered && domain.applePayActive),
    domains,
    missingDomains: domains
      .filter((domain) => !domain.registered)
      .map((domain) => domain.domain),
    inactiveApplePayDomains: domains
      .filter((domain) => domain.registered && !domain.applePayActive)
      .map((domain) => domain.domain),
  }
}
