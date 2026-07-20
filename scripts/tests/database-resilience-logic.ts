import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  resolveDbQueryRuntimeConfig,
  resolvePrismaTransactionOptions,
} from "../../src/lib/db-runtime-config"

const repoRoot = process.cwd()

function readSource(relativePath: string) {
  return readFileSync(path.join(repoRoot, relativePath), "utf8")
}

assert.deepEqual(resolvePrismaTransactionOptions({}), {
  maxWait: 10_000,
  timeout: 30_000,
})
assert.deepEqual(
  resolvePrismaTransactionOptions({
    PRISMA_TRANSACTION_MAX_WAIT_MS: "12000",
    PRISMA_TRANSACTION_TIMEOUT_MS: "45000",
  }),
  { maxWait: 12_000, timeout: 45_000 }
)
assert.deepEqual(
  resolvePrismaTransactionOptions({
    PRISMA_TRANSACTION_MAX_WAIT_MS: "invalid",
    PRISMA_TRANSACTION_TIMEOUT_MS: "0",
  }),
  { maxWait: 10_000, timeout: 30_000 }
)

const pooledUrl =
  "postgresql://example:example@pooler.example.com:6543/postgres?pgbouncer=true&connection_limit=10"
assert.deepEqual(
  resolveDbQueryRuntimeConfig({ DATABASE_URL: pooledUrl, DB_QUERY_MODE: "parallel" }),
  { concurrency: 2, isLowPoolMode: false },
  "Transaction-pooler traffic must remain bounded even when parallel mode is requested"
)
assert.deepEqual(
  resolveDbQueryRuntimeConfig({
    DATABASE_URL: pooledUrl,
    DB_QUERY_CONCURRENCY: "3",
  }),
  { concurrency: 3, isLowPoolMode: false },
  "An explicit measured concurrency should override the safe pooler default"
)
assert.deepEqual(
  resolveDbQueryRuntimeConfig({
    DATABASE_URL:
      "postgresql://example:example@pooler.example.com:6543/postgres?pgbouncer=true&connection_limit=1",
  }),
  { concurrency: 1, isLowPoolMode: true }
)
assert.deepEqual(
  resolveDbQueryRuntimeConfig({
    DATABASE_URL: "postgresql://example:example@db.example.com:5432/postgres",
    DB_QUERY_MODE: "parallel",
  }),
  { concurrency: Number.POSITIVE_INFINITY, isLowPoolMode: false },
  "Unbounded parallelism remains an explicit option only for non-pooler connections"
)

const dbSource = readSource("src/lib/db.ts")
const manualCreditSource = readSource("src/lib/manual-credit-adjustment.ts")
const classCancellationSource = readSource("src/lib/class-session-cancellation.ts")

assert.match(
  dbSource,
  /transactionOptions: PRISMA_TRANSACTION_OPTIONS/g,
  "Every Prisma client should inherit the shared interactive-transaction budget"
)
assert.match(
  manualCreditSource,
  /TransactionIsolationLevel\.Serializable,[\s\S]*maxWait: 10_000,[\s\S]*timeout: 30_000/,
  "Manual credit adjustments should retain serializable isolation with the safe transaction budget"
)
assert.match(
  classCancellationSource,
  /dbClient\.\$transaction\([\s\S]*PRISMA_TRANSACTION_OPTIONS\)/,
  "Class cancellation should use the safe transaction budget even with an injected Prisma client"
)

console.log("Database resilience logic checks passed")
