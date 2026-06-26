import fs from "fs"
import path from "path"
import { PrismaClient } from "@prisma/client"
import Stripe from "stripe"

type Args = {
  studio: string
  domains: string[]
  apply: boolean
  includePlatform: boolean
}

function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return

  for (const line of fs.readFileSync(filePath, "utf8").split(/\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)=(.*)$/)
    if (!match) continue

    const [, key, rawValue] = match
    if (process.env[key] !== undefined) continue

    let value = rawValue.trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    process.env[key] = value
  }
}

function parseArgs(): Args {
  const args = process.argv.slice(2)
  const parsed: Args = {
    studio: "reformed",
    domains: [],
    apply: false,
    includePlatform: true,
  }

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === "--studio") {
      parsed.studio = args[++index] || parsed.studio
    } else if (arg === "--domains") {
      parsed.domains = (args[++index] || "")
        .split(",")
        .map((domain) => normalizeDomain(domain))
        .filter(Boolean)
    } else if (arg === "--domain") {
      const domain = normalizeDomain(args[++index] || "")
      if (domain) parsed.domains.push(domain)
    } else if (arg === "--apply") {
      parsed.apply = true
    } else if (arg === "--skip-platform") {
      parsed.includePlatform = false
    } else if (arg === "--help" || arg === "-h") {
      printHelp()
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  parsed.domains = Array.from(new Set(parsed.domains))
  if (parsed.domains.length === 0) {
    parsed.domains = [
      "thecurrent.app",
      "www.thecurrent.app",
      "joinreformedpilates.com",
      "www.joinreformedpilates.com",
    ]
  }

  return parsed
}

function normalizeDomain(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
}

function printHelp() {
  console.log(`Usage:
  npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/register-studio-payment-method-domains.ts [options]

Options:
  --studio <subdomain-or-id>   Studio to inspect. Defaults to reformed.
  --domain <domain>            Add one domain. Can be repeated.
  --domains <a,b,c>            Add comma-separated domains.
  --apply                      Register missing domains. Without this, dry-run only.
  --skip-platform              Only check/register connected accounts.

Apple Pay with Stripe Elements + Connect direct charges requires the payment
method domains on every connected account that creates PaymentIntents. For
cross-domain embeds, register both the top-level site and iframe source domain.`)
}

function maskAccountId(accountId: string | null | undefined) {
  if (!accountId) return null
  if (accountId.length <= 12) return accountId
  return `${accountId.slice(0, 8)}...${accountId.slice(-4)}`
}

function summarizeDomain(domain: Stripe.PaymentMethodDomain) {
  return {
    domain: domain.domain_name,
    enabled: domain.enabled,
    applePay: domain.apple_pay?.status || null,
    googlePay: domain.google_pay?.status || null,
    link: domain.link?.status || null,
    livemode: domain.livemode,
  }
}

async function ensureDomainsForScope(params: {
  stripe: Stripe
  label: string
  accountId: string | null
  domains: string[]
  apply: boolean
}) {
  const { stripe, label, accountId, domains, apply } = params
  const requestOptions = accountId ? { stripeAccount: accountId } : undefined
  const existing = await stripe.paymentMethodDomains.list({ limit: 100 }, requestOptions)
  const existingByDomain = new Map(existing.data.map((domain) => [domain.domain_name.toLowerCase(), domain]))
  const results: Array<{
    domain: string
    action: "exists" | "would_create" | "created"
    status?: ReturnType<typeof summarizeDomain>
  }> = []

  for (const domain of domains) {
    const current = existingByDomain.get(domain)
    if (current) {
      results.push({ domain, action: "exists", status: summarizeDomain(current) })
      continue
    }

    if (!apply) {
      results.push({ domain, action: "would_create" })
      continue
    }

    const created = await stripe.paymentMethodDomains.create({ domain_name: domain }, requestOptions)
    results.push({ domain, action: "created", status: summarizeDomain(created) })
  }

  console.log(JSON.stringify({
    scope: label,
    account: maskAccountId(accountId),
    apply,
    results,
  }, null, 2))
}

async function main() {
  loadEnvFile(path.join(process.cwd(), ".env.local"))
  loadEnvFile(path.join(process.cwd(), ".env"))

  const args = parseArgs()
  const stripeSecretKey = process.env.STRIPE_SECRET_KEY
  if (!stripeSecretKey) throw new Error("Missing STRIPE_SECRET_KEY")

  if (process.env.SUPABASE_PROD_DATABASE_URL && !process.env.DATABASE_URL) {
    process.env.DATABASE_URL = process.env.SUPABASE_PROD_DATABASE_URL
  }
  if (process.env.SUPABASE_PROD_DIRECT_URL && !process.env.DIRECT_URL) {
    process.env.DIRECT_URL = process.env.SUPABASE_PROD_DIRECT_URL
  }

  const prisma = new PrismaClient()
  const stripe = new Stripe(stripeSecretKey)

  try {
    const studio = await prisma.studio.findFirst({
      where: {
        OR: [
          { id: args.studio },
          { subdomain: args.studio },
        ],
      },
      select: {
        id: true,
        name: true,
        subdomain: true,
        stripeAccountId: true,
      },
    })

    if (!studio) throw new Error(`Studio not found: ${args.studio}`)

    const studioStripeAccounts = await prisma.studioStripeAccount.findMany({
      where: { studioId: studio.id },
      select: {
        label: true,
        stripeAccountId: true,
        chargesEnabled: true,
        onboardingComplete: true,
        currency: true,
        location: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
    })

    console.log(JSON.stringify({
      studio: {
        id: studio.id,
        name: studio.name,
        subdomain: studio.subdomain,
      },
      domains: args.domains,
      mode: args.apply ? "apply" : "dry_run",
    }, null, 2))

    if (args.includePlatform) {
      await ensureDomainsForScope({
        stripe,
        label: "platform",
        accountId: null,
        domains: args.domains,
        apply: args.apply,
      })
    }

    const connectedAccounts = studioStripeAccounts
    if (connectedAccounts.length === 0 && studio.stripeAccountId) {
      connectedAccounts.push({
        label: "legacy studio account",
        stripeAccountId: studio.stripeAccountId,
        chargesEnabled: true,
        onboardingComplete: true,
        currency: "",
        location: null,
      })
    }

    for (const account of connectedAccounts) {
      if (!account.stripeAccountId) continue

      await ensureDomainsForScope({
        stripe,
        label: [
          account.label || "connected account",
          account.location?.name,
          account.currency?.toUpperCase(),
          account.chargesEnabled ? "charges enabled" : "charges disabled",
          account.onboardingComplete ? "onboarded" : "not onboarded",
        ].filter(Boolean).join(" / "),
        accountId: account.stripeAccountId,
        domains: args.domains,
        apply: args.apply,
      })
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
