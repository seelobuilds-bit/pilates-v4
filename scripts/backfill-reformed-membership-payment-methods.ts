import fs from "fs"
import { PrismaClient } from "@prisma/client"
import Stripe from "stripe"

function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return
  for (const line of fs.readFileSync(filePath, "utf8").split(/\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)=(.*)$/)
    if (!match) continue
    const [, key, rawValue] = match
    if (process.env[key] !== undefined) continue
    let value = rawValue.trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    process.env[key] = value
  }
}

function mask(value: string | null | undefined) {
  if (!value) return null
  return value.length > 12 ? `${value.slice(0, 8)}...${value.slice(-4)}` : value
}

async function resolveCard(stripe: Stripe, stripeAccountId: string, customerId: string) {
  const customer = await stripe.customers.retrieve(customerId, { stripeAccount: stripeAccountId })
  if ("deleted" in customer && customer.deleted) return null

  const defaultPaymentMethod = customer.invoice_settings?.default_payment_method
  const defaultPaymentMethodId =
    typeof defaultPaymentMethod === "string" ? defaultPaymentMethod : defaultPaymentMethod?.id || null

  if (defaultPaymentMethodId) {
    const paymentMethod = await stripe.paymentMethods.retrieve(defaultPaymentMethodId, {
      stripeAccount: stripeAccountId,
    })
    return { paymentMethod, isDefault: true }
  }

  const paymentMethods = await stripe.paymentMethods.list(
    { customer: customerId, type: "card", limit: 1 },
    { stripeAccount: stripeAccountId }
  )
  const paymentMethod = paymentMethods.data[0]
  return paymentMethod ? { paymentMethod, isDefault: false } : null
}

async function main() {
  loadEnvFile(".env.local")
  loadEnvFile(".env")

  const apply = process.argv.includes("--apply")
  const studioSubdomain = process.argv.includes("--studio")
    ? process.argv[process.argv.indexOf("--studio") + 1]
    : "reformed"

  if (process.env.SUPABASE_PROD_DATABASE_URL && !process.env.DATABASE_URL) {
    process.env.DATABASE_URL = process.env.SUPABASE_PROD_DATABASE_URL
  }
  if (process.env.SUPABASE_PROD_DIRECT_URL && !process.env.DIRECT_URL) {
    process.env.DIRECT_URL = process.env.SUPABASE_PROD_DIRECT_URL
  }
  if (!process.env.STRIPE_SECRET_KEY) throw new Error("Missing STRIPE_SECRET_KEY")

  const prisma = new PrismaClient()
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)

  try {
    const studio = await prisma.studio.findUnique({
      where: { subdomain: studioSubdomain },
      select: { id: true, name: true, subdomain: true },
    })
    if (!studio) throw new Error(`Studio not found: ${studioSubdomain}`)

    const plans = await prisma.clientBookingPlan.findMany({
      where: {
        studioId: studio.id,
        kind: "MEMBERSHIP",
        status: "active",
      },
      select: {
        id: true,
        title: true,
        stripeCustomerId: true,
        stripeConnectedAccountId: true,
        stripePaymentMethodId: true,
        locationName: true,
        client: { select: { firstName: true, lastName: true, email: true } },
      },
      orderBy: [{ locationName: "asc" }, { title: "asc" }],
    })

    const summary = {
      studio: studio.subdomain,
      mode: apply ? "apply" : "dry_run",
      activeMembershipPlans: plans.length,
      alreadyHadPaymentMethod: 0,
      wouldBackfill: 0,
      backfilled: 0,
      missingCard: 0,
      errors: 0,
      samples: [] as Array<Record<string, unknown>>,
    }

    for (const plan of plans) {
      if (plan.stripePaymentMethodId) {
        summary.alreadyHadPaymentMethod += 1
        continue
      }

      if (!plan.stripeCustomerId || !plan.stripeConnectedAccountId) {
        summary.missingCard += 1
        summary.samples.push({
          client: `${plan.client.firstName} ${plan.client.lastName}`,
          email: plan.client.email,
          location: plan.locationName,
          title: plan.title,
          problem: "missing linked Stripe customer/account",
        })
        continue
      }

      try {
        const resolved = await resolveCard(stripe, plan.stripeConnectedAccountId, plan.stripeCustomerId)
        if (!resolved) {
          summary.missingCard += 1
          summary.samples.push({
            client: `${plan.client.firstName} ${plan.client.lastName}`,
            email: plan.client.email,
            location: plan.locationName,
            title: plan.title,
            problem: "no card on linked Stripe customer",
          })
          continue
        }

        if (apply) {
          await prisma.clientBookingPlan.update({
            where: { id: plan.id },
            data: { stripePaymentMethodId: resolved.paymentMethod.id },
          })
          summary.backfilled += 1
        } else {
          summary.wouldBackfill += 1
        }

        if (summary.samples.length < 12) {
          summary.samples.push({
            client: `${plan.client.firstName} ${plan.client.lastName}`,
            email: plan.client.email,
            location: plan.locationName,
            title: plan.title,
            paymentMethod: mask(resolved.paymentMethod.id),
            brand: resolved.paymentMethod.card?.brand || null,
            last4: resolved.paymentMethod.card?.last4 || null,
            isDefault: resolved.isDefault,
          })
        }
      } catch (error) {
        summary.errors += 1
        summary.samples.push({
          client: `${plan.client.firstName} ${plan.client.lastName}`,
          email: plan.client.email,
          location: plan.locationName,
          title: plan.title,
          problem: error instanceof Error ? error.message : String(error),
        })
      }
    }

    console.log(JSON.stringify(summary, null, 2))
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
