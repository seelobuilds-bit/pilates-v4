import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { writeFileSync } from "node:fs"

const EXPECTED_BRANCH = "codex/provider-agnostic-payments"

const branch = execFileSync("git", ["branch", "--show-current"], {
  encoding: "utf8",
}).trim()
assert.equal(branch, EXPECTED_BRANCH)

const revision = process.env.PAYMENT_MIGRATION_BASELINE_REVISION?.trim() || ""
assert.match(revision, /^[0-9a-f]{8,40}$/i, "A pinned baseline commit is required")
const schema = execFileSync(
  "git",
  ["show", `${revision}:prisma/schema.prisma`],
  { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }
)
assert.equal(
  schema.includes("model PaymentProviderAccount"),
  false,
  "The selected revision already contains the provider-payment schema"
)

const outputPath = `/tmp/provider-payment-baseline-${revision}.prisma`
writeFileSync(outputPath, schema, { encoding: "utf8", mode: 0o600 })
console.log(outputPath)
