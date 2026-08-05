import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { spawnSync } from "node:child_process"
import {
  PROVIDER_PAYMENT_MIGRATION_CONFIRMATION,
  requireProviderPaymentMigrationTarget,
  safeProviderPaymentMigrationTargetLabel,
} from "./lib/provider-payment-migration-target"

const target = requireProviderPaymentMigrationTarget()
const root = process.cwd()
const baselineSchema = resolve(
  process.env.PAYMENT_MIGRATION_BASELINE_SCHEMA?.trim() || ""
)

if (process.env.PAYMENT_MIGRATION_TEST_CONFIRM !== PROVIDER_PAYMENT_MIGRATION_CONFIRMATION) {
  throw new Error(
    `Set PAYMENT_MIGRATION_TEST_CONFIRM=${PROVIDER_PAYMENT_MIGRATION_CONFIRMATION} to modify the disposable local database`
  )
}
if (!process.env.PAYMENT_MIGRATION_BASELINE_SCHEMA?.trim() || !existsSync(baselineSchema)) {
  throw new Error("PAYMENT_MIGRATION_BASELINE_SCHEMA must point to an existing schema file")
}

function capture(command: string, args: string[]) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: target.childEnvironment,
    encoding: "utf8",
    shell: false,
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${command} safety check failed before migration verification`)
  }
  return result.stdout.trim()
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: target.childEnvironment,
    stdio: "inherit",
    shell: false,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} migration-verification step failed`)
}

function pinnedSchema(sourcePath: string, outputPath: string) {
  const source = readFileSync(sourcePath, "utf8")
  let replacements = 0
  const pinned = source.replace(
    /^(\s*(?:url|directUrl)\s*=\s*)env\("(?:DATABASE_URL|DIRECT_URL)"\)\s*$/gm,
    (_line, prefix: string) => {
      replacements += 1
      return `${prefix}env("PAYMENT_MIGRATION_TEST_DATABASE_URL")`
    }
  )
  if (replacements !== 2) {
    throw new Error("Prisma schema target pinning did not find exactly one url and directUrl")
  }
  writeFileSync(outputPath, pinned, { encoding: "utf8", mode: 0o600 })
  return outputPath
}

const identity = capture("psql", [
  "--no-psqlrc",
  "-v",
  "ON_ERROR_STOP=1",
  "-Atc",
  "SELECT current_database() || '|' || COALESCE(host(inet_server_addr()), '') || '|' || inet_server_port();",
])
const [actualDatabase, actualAddress, actualPort] = identity.split("|")
if (
  actualDatabase !== target.databaseName ||
  !new Set(["127.0.0.1", "::1"]).has(actualAddress) ||
  actualPort !== target.port
) {
  throw new Error("PostgreSQL reported a target other than the approved disposable loopback database")
}

const supabaseRoleCount = capture("psql", [
  "--no-psqlrc",
  "-v",
  "ON_ERROR_STOP=1",
  "-Atc",
  "SELECT COUNT(*) FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role');",
])
if (supabaseRoleCount !== "3") {
  throw new Error(
    "The disposable cluster must contain non-login anon, authenticated and service_role roles before the provider migration is tested"
  )
}

const temporarySchemaDirectory = mkdtempSync(
  join(tmpdir(), "current-provider-payment-migration-")
)
try {
  const pinnedBaselineSchema = pinnedSchema(
    baselineSchema,
    join(temporarySchemaDirectory, "baseline.prisma")
  )
  const pinnedCurrentSchema = pinnedSchema(
    resolve(root, "prisma/schema.prisma"),
    join(temporarySchemaDirectory, "current.prisma")
  )

  run("pnpm", [
    "exec",
    "prisma",
    "db",
    "push",
    "--schema",
    pinnedBaselineSchema,
    "--skip-generate",
    "--accept-data-loss",
  ])

  const migrationFile = resolve(root, "prisma/sql/add_provider_agnostic_payments.sql")
  for (let application = 1; application <= 2; application += 1) {
    run("psql", [
      "--no-psqlrc",
      "-v",
      "ON_ERROR_STOP=1",
      "-f",
      migrationFile,
    ])
  }

  run("pnpm", [
    "exec",
    "prisma",
    "migrate",
    "diff",
    "--from-schema-datasource",
    pinnedCurrentSchema,
    "--to-schema-datamodel",
    pinnedCurrentSchema,
    "--exit-code",
  ])

  const providerTableState = capture("psql", [
    "--no-psqlrc",
    "-v",
    "ON_ERROR_STOP=1",
    "-Atc",
    `WITH required(name) AS (
       VALUES
         ('PaymentProviderAccount'),('PaymentProviderCredentialVersion'),
         ('PaymentProviderAccountCapability'),('PaymentRoute'),('ProviderCustomer'),
         ('ProviderPaymentMethod'),('StoredPaymentMandate'),('ProviderBillingAgreement'),
         ('PaymentOperation'),('PaymentOperationAttempt'),('PaymentDispute'),('ProviderWebhookEndpoint'),
         ('ProviderWebhookEvent')
     ), state AS (
       SELECT required.name, tables.oid, tables.relrowsecurity
       FROM required
       LEFT JOIN pg_namespace AS namespaces ON namespaces.nspname = 'public'
       LEFT JOIN pg_class AS tables
         ON tables.relname = required.name AND tables.relnamespace = namespaces.oid
     )
     SELECT
       COUNT(*) FILTER (WHERE oid IS NOT NULL) || '|' ||
       COUNT(*) FILTER (WHERE relrowsecurity IS TRUE) || '|' ||
       (SELECT COUNT(*) FROM information_schema.table_privileges
        WHERE table_schema = 'public'
          AND table_name IN (SELECT name FROM required)
          AND grantee IN ('anon','authenticated','service_role'))
     FROM state;`,
  ])
  if (providerTableState !== "13|13|0") {
    throw new Error(
      "Provider migration postflight failed: expected 13 tables with RLS and zero public-role grants"
    )
  }

  console.log(
    JSON.stringify({
      ok: true,
      target: safeProviderPaymentMigrationTargetLabel(target),
      migrationApplications: 2,
      providerTablesWithRls: 13,
      publicRoleGrants: 0,
      prismaSchemaDiff: "clean",
    })
  )
} finally {
  rmSync(temporarySchemaDirectory, { recursive: true, force: true })
}
