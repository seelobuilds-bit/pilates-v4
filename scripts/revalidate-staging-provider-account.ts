import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { db } from "../src/lib/db"
import { getPaymentProviderAccountService } from "../src/lib/payments/provider-account-runtime"
import type { PaymentProviderName } from "../src/lib/payments/provider-types"

const EXPECTED_BRANCH = "codex/provider-agnostic-payments"
const STAGING_PROJECT_REFERENCE = "qedkwzakvnbwqpcnxtah"
const PRODUCTION_PROJECT_REFERENCE = "bjbnhzniewdbzmwiuank"
const SUPPORTED_PROVIDERS = new Set<PaymentProviderName>([
  "STRIPE",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL",
  "SUMUP",
])

function required(name: string) {
  const value = process.env[name]?.trim()
  assert.ok(value, `${name} is required`)
  return value
}

function providerArgument() {
  const argument = process.argv.slice(2).find((value) => value.startsWith("--provider="))
  assert.ok(argument, "Use --provider=PAYPAL (or another supported provider).")
  const provider = argument.slice("--provider=".length).trim().toUpperCase() as PaymentProviderName
  assert.ok(SUPPORTED_PROVIDERS.has(provider), "The provider is not supported by this staging utility.")
  return provider
}

function assertStagingOnly() {
  assert.equal(
    execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(),
    EXPECTED_BRANCH,
    `This utility only runs on ${EXPECTED_BRANCH}`
  )
  assert.equal(
    process.env.PAYMENT_PROVIDER_STAGING_REVALIDATE,
    "true",
    "Set PAYMENT_PROVIDER_STAGING_REVALIDATE=true explicitly."
  )
  const databaseUrl = new URL(required("DATABASE_URL"))
  const identity = `${databaseUrl.hostname}.${decodeURIComponent(databaseUrl.username)}`
  assert.ok(identity.includes(STAGING_PROJECT_REFERENCE), "DATABASE_URL must point to staging Supabase.")
  assert.equal(identity.includes(PRODUCTION_PROJECT_REFERENCE), false, "Production is prohibited.")
}

async function main() {
  assertStagingOnly()
  const provider = providerArgument()
  const subdomain = required("PAYMENT_TEST_STUDIO_SUBDOMAIN")
  const studio = await db.studio.findUnique({
    where: { subdomain },
    select: { id: true, subdomain: true },
  })
  assert.ok(studio, "The named staging studio was not found.")

  const service = getPaymentProviderAccountService()
  const matches = (await service.listAccounts(studio.id)).filter(
    (account) =>
      account.provider === provider &&
      account.environment === "SANDBOX" &&
      account.status !== "REVOKED"
  )
  assert.equal(matches.length, 1, `Expected exactly one active ${provider} sandbox account.`)

  const account = await service.revalidate(studio.id, matches[0].id)
  console.log(
    JSON.stringify(
      {
        ok: true,
        studio: studio.subdomain,
        provider: account.provider,
        status: account.status,
        acceptsNewPayments: account.acceptsNewPayments,
        capabilities: account.capabilities.map((capability) => ({
          capability: capability.capability,
          status: capability.status,
        })),
        lastValidatedAt: account.lastValidatedAt,
      },
      null,
      2
    )
  )
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Staging provider revalidation failed.")
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
