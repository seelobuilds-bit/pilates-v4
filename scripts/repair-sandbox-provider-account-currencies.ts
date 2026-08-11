import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { writeFileSync } from "node:fs"
import { db } from "../src/lib/db"

const EXPECTED_BRANCH = "codex/provider-agnostic-payments"
const STAGING_PROJECT_REFERENCE = "qedkwzakvnbwqpcnxtah"
const PRODUCTION_PROJECT_REFERENCE = "bjbnhzniewdbzmwiuank"
const TARGETS = [
  ["REVOLUT", "PAYMENT_TEST_REVOLUT_PROVIDER_ACCOUNT_ID"],
  ["PAYPAL", "PAYMENT_TEST_PAYPAL_PROVIDER_ACCOUNT_ID"],
] as const

function required(name: string) {
  const value = process.env[name]?.trim()
  assert.ok(value, `${name} is required`)
  return value
}

function assertStagingOnly() {
  assert.equal(
    execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(),
    EXPECTED_BRANCH
  )
  assert.equal(process.env.PAYMENT_PROVIDER_STAGING_CURRENCY_REPAIR, "true")
  const databaseUrl = new URL(required("DATABASE_URL"))
  const identity = `${databaseUrl.hostname}.${decodeURIComponent(databaseUrl.username)}`
  assert.ok(identity.includes(STAGING_PROJECT_REFERENCE), "DATABASE_URL must target staging")
  assert.equal(identity.includes(PRODUCTION_PROJECT_REFERENCE), false, "Production is prohibited")
}

async function main() {
  assertStagingOnly()
  const studio = await db.studio.findUnique({
    where: { subdomain: required("PAYMENT_TEST_STUDIO_SUBDOMAIN") },
    select: { id: true, subdomain: true },
  })
  assert.ok(studio, "The staging test studio was not found")

  const targets = TARGETS.map(([provider, variable]) => ({
    provider,
    id: required(variable),
  }))
  const before = await db.paymentProviderAccount.findMany({
    where: { studioId: studio.id, id: { in: targets.map((target) => target.id) } },
    select: {
      id: true,
      provider: true,
      environment: true,
      label: true,
      defaultCurrency: true,
      supportedCurrencies: true,
      updatedAt: true,
    },
    orderBy: { provider: "asc" },
  })
  assert.equal(before.length, targets.length, "Every named provider account must exist")
  for (const target of targets) {
    const account = before.find((candidate) => candidate.id === target.id)
    assert.ok(account, `${target.provider} account was not found`)
    assert.equal(account.provider, target.provider)
    assert.equal(account.environment, "SANDBOX")
    assert.ok(account.label.endsWith("sandbox certification"))
  }

  const backupPath = `/tmp/provider-payment-staging-currency-backup-${Date.now()}.json`
  writeFileSync(backupPath, `${JSON.stringify({ studio: studio.subdomain, accounts: before }, null, 2)}\n`, {
    mode: 0o600,
  })

  await db.$transaction(
    targets.map((target) =>
      db.paymentProviderAccount.update({
        where: { id: target.id, studioId: studio.id },
        data: { defaultCurrency: "eur", supportedCurrencies: ["eur"] },
      })
    )
  )

  const after = await db.paymentProviderAccount.findMany({
    where: { studioId: studio.id, id: { in: targets.map((target) => target.id) } },
    select: { provider: true, defaultCurrency: true, supportedCurrencies: true },
    orderBy: { provider: "asc" },
  })
  assert.ok(after.every((account) =>
    account.defaultCurrency === "eur" && account.supportedCurrencies.includes("eur")
  ))
  console.log(JSON.stringify({ ok: true, backupPath, accounts: after }, null, 2))
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Staging currency repair failed")
    process.exitCode = 1
  })
  .finally(async () => db.$disconnect())
