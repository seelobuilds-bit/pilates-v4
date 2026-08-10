import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { db } from "../src/lib/db"
import { getPaymentProviderAccountService } from "../src/lib/payments/provider-account-runtime"

const STAGING_PROJECT_REFERENCE = "qedkwzakvnbwqpcnxtah"
const PRODUCTION_PROJECT_REFERENCE = "bjbnhzniewdbzmwiuank"
const EXPECTED_BRANCH = "codex/provider-agnostic-payments"

function required(name: string) {
  const value = process.env[name]?.trim()
  assert.ok(value, `${name} is required`)
  return value
}

function optional(name: string) {
  return process.env[name]?.trim() || null
}

function sumUpPublicConfig() {
  const googlePayMerchantId = optional("PAYMENT_TEST_SUMUP_GOOGLE_PAY_MERCHANT_ID")
  const googlePayMerchantName = optional("PAYMENT_TEST_SUMUP_GOOGLE_PAY_MERCHANT_NAME")
  assert.equal(
    Boolean(googlePayMerchantId),
    Boolean(googlePayMerchantName),
    "SumUp Google Pay merchant ID and name must be configured together"
  )
  return {
    recurringPaymentsCertified:
      optional("PAYMENT_TEST_SUMUP_RECURRING_CERTIFIED") === "true",
    merchantCountry: "IE",
    ...(googlePayMerchantId && googlePayMerchantName
      ? { googlePayMerchantId, googlePayMerchantName }
      : {}),
  }
}

function assertStagingOnly() {
  assert.equal(
    execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(),
    EXPECTED_BRANCH,
    `This script only runs on ${EXPECTED_BRANCH}`
  )
  assert.equal(
    process.env.PAYMENT_PROVIDER_STAGING_ACCOUNT_SETUP,
    "true",
    "Set PAYMENT_PROVIDER_STAGING_ACCOUNT_SETUP=true explicitly"
  )
  assert.equal(process.env.PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT, "SANDBOX")
  assert.equal(process.env.PAYMENT_PROVIDER_CREDENTIAL_VAULT_ENABLED, "true")
  assert.equal(process.env.PAYMENT_PROVIDER_SENSITIVE_SQL_LOGGING_REVIEWED, "true")
  assert.equal((process.env.PAYMENT_LIVE_PROVIDER_ALLOWLIST || "").trim(), "")
  assert.equal(
    new URL(required("PAYMENT_PROVIDER_WEBHOOK_BASE_URL")).hostname,
    "staging.thecurrent.app"
  )

  const databaseUrl = new URL(required("DATABASE_URL"))
  const identity = `${databaseUrl.hostname}.${decodeURIComponent(databaseUrl.username)}`
  assert.ok(identity.includes(STAGING_PROJECT_REFERENCE), "DATABASE_URL must be the staging Supabase project")
  assert.equal(identity.includes(PRODUCTION_PROJECT_REFERENCE), false, "Production database is prohibited")
}

function accountInputs() {
  return [
    {
      provider: "STRIPE",
      environment: "SANDBOX",
      externalMerchantAccountId: required("PAYMENT_TEST_STRIPE_ACCOUNT_ID"),
      label: "Stripe sandbox certification",
      defaultCurrency: "EUR",
      credential: {
        authScheme: "API_KEY",
        secrets: { secretKey: required("PAYMENT_TEST_STRIPE_SECRET_KEY") },
      },
      publicConfig: { publishableKey: required("PAYMENT_TEST_STRIPE_PUBLISHABLE_KEY") },
    },
    {
      provider: "REVOLUT",
      environment: "SANDBOX",
      externalMerchantAccountId: required("PAYMENT_TEST_REVOLUT_MERCHANT_REFERENCE"),
      label: "Revolut sandbox certification",
      defaultCurrency: "EUR",
      credential: {
        authScheme: "API_KEY",
        secrets: { apiKey: required("PAYMENT_TEST_REVOLUT_API_KEY") },
      },
      publicConfig: { publicToken: required("PAYMENT_TEST_REVOLUT_PUBLIC_TOKEN") },
    },
    {
      provider: "MOLLIE",
      environment: "SANDBOX",
      externalMerchantAccountId: required("PAYMENT_TEST_MOLLIE_PROFILE_ID"),
      label: "Mollie sandbox certification",
      defaultCurrency: "EUR",
      credential: {
        authScheme: "API_KEY",
        secrets: { apiKey: required("PAYMENT_TEST_MOLLIE_API_KEY") },
      },
    },
    {
      provider: "SQUARE",
      environment: "SANDBOX",
      externalMerchantAccountId: required("PAYMENT_TEST_SQUARE_LOCATION_ID"),
      label: "Square sandbox certification",
      defaultCurrency: "EUR",
      credential: {
        authScheme: "OAUTH2",
        secrets: { accessToken: required("PAYMENT_TEST_SQUARE_ACCESS_TOKEN") },
      },
      publicConfig: {
        applicationId: required("PAYMENT_TEST_SQUARE_APPLICATION_ID"),
        merchantCountry: "IE",
      },
    },
    {
      provider: "PAYPAL",
      environment: "SANDBOX",
      externalMerchantAccountId: required("PAYMENT_TEST_PAYPAL_CLIENT_ID"),
      label: "PayPal sandbox certification",
      defaultCurrency: "EUR",
      credential: {
        authScheme: "KEY_PAIR",
        secrets: {
          clientId: required("PAYMENT_TEST_PAYPAL_CLIENT_ID"),
          clientSecret: required("PAYMENT_TEST_PAYPAL_CLIENT_SECRET"),
        },
      },
    },
    {
      provider: "SUMUP",
      environment: "SANDBOX",
      externalMerchantAccountId: required("PAYMENT_TEST_SUMUP_MERCHANT_CODE"),
      label: "SumUp sandbox certification",
      defaultCurrency: "EUR",
      credential: {
        authScheme: "API_KEY",
        secrets: { apiKey: required("PAYMENT_TEST_SUMUP_API_KEY") },
      },
      publicConfig: sumUpPublicConfig(),
    },
  ] as const
}

async function main() {
  assertStagingOnly()
  const subdomain = required("PAYMENT_TEST_STUDIO_SUBDOMAIN")
  const studio = await db.studio.findUnique({
    where: { subdomain },
    select: { id: true, ownerId: true, subdomain: true },
  })
  assert.ok(studio, "The named staging test studio was not found")

  const service = getPaymentProviderAccountService()
  const initial = await service.listAccounts(studio.id)
  const reports: Array<Record<string, unknown>> = []

  for (const input of accountInputs()) {
    const existing = initial.find((account) =>
      account.provider === input.provider &&
      account.environment === "SANDBOX" &&
      account.externalMerchantAccountId === input.externalMerchantAccountId
    )
    if (existing) {
      if (
        input.provider === "REVOLUT" &&
        existing.credentialVersions[0]?.publicConfig?.publicToken !==
          required("PAYMENT_TEST_REVOLUT_PUBLIC_TOKEN")
      ) {
        const rotated = await service.rotate(
          studio.id,
          studio.ownerId,
          existing.id,
          {
            credential: {
              authScheme: "API_KEY",
              secrets: {
                apiKey: required("PAYMENT_TEST_REVOLUT_API_KEY"),
                webhookSecret: required("PAYMENT_TEST_REVOLUT_WEBHOOK_SECRET"),
              },
            },
            publicConfig: {
              publicToken: required("PAYMENT_TEST_REVOLUT_PUBLIC_TOKEN"),
            },
          }
        )
        reports.push({
          provider: input.provider,
          result: "rotated-public-config",
          status: rotated.status,
        })
        continue
      }
      if (
        input.provider === "SQUARE" &&
        existing.credentialVersions[0]?.publicConfig?.merchantCountry !== "IE"
      ) {
        const rotated = await service.rotate(
          studio.id,
          studio.ownerId,
          existing.id,
          {
            credential: {
              authScheme: "OAUTH2",
              secrets: {
                accessToken: required("PAYMENT_TEST_SQUARE_ACCESS_TOKEN"),
                webhookSecret: required("PAYMENT_TEST_SQUARE_WEBHOOK_SIGNATURE_KEY"),
              },
            },
            publicConfig: {
              applicationId: required("PAYMENT_TEST_SQUARE_APPLICATION_ID"),
              merchantCountry: "IE",
            },
          }
        )
        reports.push({
          provider: input.provider,
          result: "rotated-wallet-config",
          status: rotated.status,
        })
        continue
      }
      if (
        input.provider === "SUMUP" &&
        JSON.stringify(existing.credentialVersions[0]?.publicConfig || {}) !==
          JSON.stringify(sumUpPublicConfig())
      ) {
        const rotated = await service.rotate(
          studio.id,
          studio.ownerId,
          existing.id,
          {
            credential: {
              authScheme: "API_KEY",
              secrets: { apiKey: required("PAYMENT_TEST_SUMUP_API_KEY") },
            },
            publicConfig: sumUpPublicConfig(),
          }
        )
        reports.push({
          provider: input.provider,
          result: "rotated-wallet-config",
          status: rotated.status,
        })
        continue
      }
      reports.push({ provider: input.provider, result: "already-present", status: existing.status })
      continue
    }
    try {
      const created = await service.create(studio.id, studio.ownerId, input)
      reports.push({
        provider: created.provider,
        result: "created",
        status: created.status,
        credentialReturned: Object.prototype.hasOwnProperty.call(created, "credential"),
      })
    } catch (error) {
      reports.push({
        provider: input.provider,
        result: "rejected",
        message: error instanceof Error ? error.message : "Provider account validation failed",
      })
    }
  }

  const stored = await service.listAccounts(studio.id)
  const certificationAccounts = stored.filter((account) =>
    account.environment === "SANDBOX" && account.label.endsWith("sandbox certification")
  )
  const serialized = JSON.stringify(certificationAccounts)
  for (const name of [
    "PAYMENT_TEST_STRIPE_SECRET_KEY",
    "PAYMENT_TEST_REVOLUT_API_KEY",
    "PAYMENT_TEST_MOLLIE_API_KEY",
    "PAYMENT_TEST_SQUARE_ACCESS_TOKEN",
    "PAYMENT_TEST_PAYPAL_CLIENT_SECRET",
    "PAYMENT_TEST_SUMUP_API_KEY",
  ]) {
    assert.equal(serialized.includes(required(name)), false, `${name} leaked into the public account result`)
  }

  console.log(JSON.stringify({
    ok: reports.every((report) => report.result !== "rejected" || report.provider === "SUMUP"),
    studio: studio.subdomain,
    reports,
    storedCertificationAccounts: certificationAccounts.map((account) => ({
      provider: account.provider,
      status: account.status,
      acceptsNewPayments: account.acceptsNewPayments,
      credentialSummaryCount: account.credentialVersions.length,
    })),
  }, null, 2))
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Staging provider account setup failed")
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
