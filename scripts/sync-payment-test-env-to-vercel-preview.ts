import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { parseEnv } from "node:util"

const EXPECTED_BRANCH = "codex/provider-agnostic-payments"
const TEST_ENV_PATH = resolve(process.cwd(), ".env.payment-tests.local")

function main() {
  assert.equal(execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(), EXPECTED_BRANCH)
  assert.equal(process.env.PAYMENT_TEST_VERCEL_PREVIEW_SYNC, "true", "Set PAYMENT_TEST_VERCEL_PREVIEW_SYNC=true explicitly")
  assert.equal(statSync(TEST_ENV_PATH).mode & 0o077, 0, "The local test environment must be owner-only")
  const values = Object.entries(parseEnv(readFileSync(TEST_ENV_PATH, "utf8")))
    .filter(([name, value]) => name.startsWith("PAYMENT_TEST_") && Boolean(value?.trim()))
    .sort(([left], [right]) => left.localeCompare(right))
  assert.ok(values.length > 0, "No PAYMENT_TEST_ values were found")

  for (const [name, value] of values) {
    const result = spawnSync(
      "vercel",
      ["env", "add", name, "preview", EXPECTED_BRANCH, "--force", "--sensitive", "--yes"],
      { input: `${value}\n`, encoding: "utf8" }
    )
    if (result.status !== 0) {
      throw new Error(`Unable to sync ${name} to the branch-only Vercel Preview environment`)
    }
    console.log(`SYNCED ${name}`)
  }
  console.log(`Synced ${values.length} sensitive test values to Preview for ${EXPECTED_BRANCH}. Production was not targeted.`)
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : "Vercel Preview test-environment sync failed")
  process.exitCode = 1
}
