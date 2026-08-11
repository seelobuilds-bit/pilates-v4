const LOCAL_DATABASE_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

export const PROVIDER_PAYMENT_MIGRATION_DATABASE_PREFIX =
  "current_provider_payment_migration_test_"
export const PROVIDER_PAYMENT_MIGRATION_CONFIRMATION =
  "APPLY_TO_DISPOSABLE_LOCAL_DATABASE"
export const PROVIDER_PAYMENT_MIGRATION_TARGET_ENV =
  "PAYMENT_MIGRATION_TEST_DATABASE_URL"

export type ProviderPaymentMigrationTarget = {
  connectionUrl: string
  databaseName: string
  hostname: string
  port: string
  childEnvironment: NodeJS.ProcessEnv
}

type PaymentMigrationEnvironment = Readonly<Record<string, string | undefined>>

function decoded(value: string, label: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new Error(`${label} is not valid URL encoding`)
  }
}

export function requireProviderPaymentMigrationTarget(
  environment: PaymentMigrationEnvironment = process.env
): ProviderPaymentMigrationTarget {
  const raw = environment.PAYMENT_MIGRATION_TEST_DATABASE_URL?.trim()
  if (!raw) {
    throw new Error(
      "PAYMENT_MIGRATION_TEST_DATABASE_URL is required; application DATABASE_URL and DIRECT_URL are never used"
    )
  }

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error("PAYMENT_MIGRATION_TEST_DATABASE_URL is not a valid PostgreSQL URL")
  }

  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Error("The migration test target must use postgresql:// or postgres://")
  }
  if (!url.username) {
    throw new Error("The migration test target must include an explicit local database user")
  }
  const hostname = url.hostname.toLowerCase()
  if (!LOCAL_DATABASE_HOSTS.has(hostname)) {
    throw new Error("The migration test target must be a loopback-only PostgreSQL server")
  }
  if (!url.port) {
    throw new Error("The migration test target must include an explicit local port")
  }
  if (!/^\d{1,5}$/.test(url.port)) {
    throw new Error("The migration test target must include a numeric local port")
  }
  if (url.search || url.hash) {
    throw new Error(
      "The migration test target must not contain query parameters or fragments"
    )
  }

  const databaseName = decoded(url.pathname.replace(/^\/+/, ""), "Database name")
  if (
    !new RegExp(
      `^${PROVIDER_PAYMENT_MIGRATION_DATABASE_PREFIX}[a-z0-9][a-z0-9_]{0,21}$`
    ).test(
      databaseName
    )
  ) {
    throw new Error(
      `The migration test database name must begin with ${PROVIDER_PAYMENT_MIGRATION_DATABASE_PREFIX}`
    )
  }

  const pgHost = hostname === "[::1]" ? "::1" : hostname
  const childEnvironment: NodeJS.ProcessEnv = {
    ...process.env,
    ...environment,
    PAYMENT_MIGRATION_TEST_DATABASE_URL: raw,
    DATABASE_URL: raw,
    DIRECT_URL: raw,
    SQL_RLS_DATABASE_URL: raw,
    LEGACY_PAYMENT_OPERATION_REPORT_DATABASE_URL: raw,
    PAYMENT_PROVIDER_E2E_ALLOW_LOCAL_DB: "true",
    PAYMENT_PROVIDER_TEST_RUNTIME: "true",
    PAYMENT_PROVIDER_MIGRATION_TEST_RUNTIME: "true",
    PGHOST: pgHost,
    PGPORT: url.port,
    PGDATABASE: databaseName,
    PGUSER: decoded(url.username, "Database user"),
    PGPASSWORD: decoded(url.password, "Database password"),
    PGCONNECT_TIMEOUT: "5",
  }
  delete childEnvironment.PGHOSTADDR
  delete childEnvironment.PGSERVICE
  delete childEnvironment.PGSERVICEFILE
  delete childEnvironment.PGPASSFILE
  delete childEnvironment.SHADOW_DATABASE_URL
  delete childEnvironment.PRISMA_DATABASE_URL
  for (const key of Object.keys(childEnvironment)) {
    if (
      /^SUPABASE_.*(?:DATABASE|DIRECT)_URL$/.test(key) ||
      /^POSTGRES_URL(?:_.*)?$/.test(key)
    ) {
      delete childEnvironment[key]
    }
  }

  return {
    connectionUrl: raw,
    databaseName,
    hostname: pgHost,
    port: url.port,
    childEnvironment,
  }
}

export function safeProviderPaymentMigrationTargetLabel(
  target: Pick<ProviderPaymentMigrationTarget, "databaseName" | "hostname" | "port">
) {
  return `${target.databaseName}@${target.hostname}:${target.port}`
}
