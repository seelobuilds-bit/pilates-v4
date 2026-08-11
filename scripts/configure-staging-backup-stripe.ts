import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { parseEnv } from "node:util"

const EXPECTED_BRANCH = "codex/provider-agnostic-payments"
const TEST_ENV_PATH = resolve(process.cwd(), ".env.payment-tests.local")

const PREVIEW_VALUES = {
  STRIPE_BACKUP_ENABLED: "true",
  STRIPE_BACKUP_ACCOUNT_ID: "PAYMENT_TEST_STRIPE_ACCOUNT_ID",
  STRIPE_BACKUP_SECRET_KEY: "PAYMENT_TEST_STRIPE_SECRET_KEY",
  STRIPE_BACKUP_PUBLISHABLE_KEY: "PAYMENT_TEST_STRIPE_PUBLISHABLE_KEY",
  STRIPE_BACKUP_WEBHOOK_SECRET: "PAYMENT_TEST_STRIPE_WEBHOOK_SECRET",
} as const

function main() {
  assert.equal(
    execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(),
    EXPECTED_BRANCH
  )
  assert.equal(
    process.env.PAYMENT_TEST_BACKUP_STRIPE_PREVIEW_SYNC,
    "true",
    "Set PAYMENT_TEST_BACKUP_STRIPE_PREVIEW_SYNC=true explicitly"
  )
  assert.equal(
    statSync(TEST_ENV_PATH).mode & 0o077,
    0,
    "The local test environment must be owner-only"
  )

  const testValues = parseEnv(readFileSync(TEST_ENV_PATH, "utf8"))
  const resolvedValues = Object.entries(PREVIEW_VALUES).map(([targetName, source]) => {
    const value = source === "true" ? source : String(testValues[source] || "").trim()
    assert.ok(value, `${source} is missing from .env.payment-tests.local`)
    return [targetName, value] as const
  })

  assert.match(testValues.PAYMENT_TEST_STRIPE_ACCOUNT_ID || "", /^acct_/)
  assert.match(testValues.PAYMENT_TEST_STRIPE_SECRET_KEY || "", /^sk_test_/)
  assert.match(testValues.PAYMENT_TEST_STRIPE_PUBLISHABLE_KEY || "", /^pk_test_/)
  assert.match(testValues.PAYMENT_TEST_STRIPE_WEBHOOK_SECRET || "", /^whsec_/)

  for (const [name, value] of resolvedValues) {
    const result = spawnSync(
      "vercel",
      ["env", "add", name, "preview", EXPECTED_BRANCH, "--force", "--sensitive", "--yes"],
      { input: `${value}\n`, encoding: "utf8" }
    )
    if (result.status !== 0) {
      throw new Error(`Unable to configure ${name} in the branch-only Preview environment`)
    }
    console.log(`CONFIGURED ${name}`)
  }

  console.log(
    `Configured sandbox backup Stripe for Preview on ${EXPECTED_BRANCH}. Production was not targeted.`
  )
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : "Backup Stripe Preview setup failed")
  process.exitCode = 1
}
