import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { db } from "../src/lib/db"
import { activateStudioPaymentAccountRoutes } from "../src/lib/payments/payment-routing-service"
import { normalizePaymentCurrency, type PaymentProviderName } from "../src/lib/payments/provider-types"

const EXPECTED_BRANCH = "codex/provider-agnostic-payments"
const STAGING_PROJECT_REFERENCE = "qedkwzakvnbwqpcnxtah"
const PRODUCTION_PROJECT_REFERENCE = "bjbnhzniewdbzmwiuank"
const SUPPORTED = new Set<PaymentProviderName>([
  "STRIPE",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL",
  "SUMUP",
])

function argument(name: string) {
  const prefix = `--${name}=`
  const value = process.argv.slice(2).find((item) => item.startsWith(prefix))?.slice(prefix.length).trim()
  assert.ok(value, `${prefix}<value> is required.`)
  return value
}

function assertStagingOnly() {
  assert.equal(
    execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(),
    EXPECTED_BRANCH,
    `This utility only runs on ${EXPECTED_BRANCH}.`
  )
  assert.equal(
    process.env.PAYMENT_PROVIDER_STAGING_ROUTE_SWITCH,
    "true",
    "Set PAYMENT_PROVIDER_STAGING_ROUTE_SWITCH=true explicitly."
  )
  assert.equal(process.env.PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT, "SANDBOX")
  const databaseUrl = new URL(process.env.DATABASE_URL || "")
  const identity = `${databaseUrl.hostname}.${decodeURIComponent(databaseUrl.username)}`
  assert.ok(identity.includes(STAGING_PROJECT_REFERENCE), "DATABASE_URL must point to staging Supabase.")
  assert.equal(identity.includes(PRODUCTION_PROJECT_REFERENCE), false, "Production is prohibited.")
}

async function main() {
  assertStagingOnly()
  const studioSubdomain = argument("studio")
  const locationName = argument("location")
  const currency = normalizePaymentCurrency(argument("currency"))
  const provider = argument("provider").toUpperCase() as PaymentProviderName
  assert.ok(SUPPORTED.has(provider), "The requested provider is not supported.")

  const studio = await db.studio.findUnique({
    where: { subdomain: studioSubdomain },
    select: {
      id: true,
      ownerId: true,
      subdomain: true,
      locations: {
        where: { name: locationName, isActive: true },
        select: { id: true, name: true },
      },
      paymentProviderAccounts: {
        where: { provider, environment: "SANDBOX", status: "ACTIVE" },
        select: { id: true, provider: true, acceptsNewPayments: true },
      },
    },
  })
  assert.ok(studio, "The staging studio was not found.")
  assert.equal(studio.locations.length, 1, "Expected exactly one active staging location with that name.")
  assert.equal(studio.paymentProviderAccounts.length, 1, `Expected exactly one active ${provider} sandbox account.`)

  const routes = await activateStudioPaymentAccountRoutes({
    studioId: studio.id,
    userId: studio.ownerId,
    providerAccountId: studio.paymentProviderAccounts[0].id,
    locationId: studio.locations[0].id,
    currency,
    environment: "SANDBOX",
  })
  console.log(JSON.stringify({
    ok: true,
    studio: studio.subdomain,
    location: studio.locations[0].name,
    provider,
    currency,
    routes: routes.map((route) => ({ purpose: route.purpose, status: route.status, version: route.version })),
  }, null, 2))
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Staging route switch failed.")
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
