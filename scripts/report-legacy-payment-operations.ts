import { Prisma, PrismaClient } from "@prisma/client"

const databaseUrl = process.env.LEGACY_PAYMENT_OPERATION_REPORT_DATABASE_URL?.trim()
if (!databaseUrl) {
  throw new Error(
    "Missing LEGACY_PAYMENT_OPERATION_REPORT_DATABASE_URL. This report intentionally does not fall back to DATABASE_URL or DIRECT_URL."
  )
}

const targetLabel = process.env.LEGACY_PAYMENT_OPERATION_REPORT_TARGET_LABEL?.trim() || "explicit-target"
const prisma = new PrismaClient({
  datasources: {
    db: { url: databaseUrl },
  },
})

const canonicalColumns = [
  "id",
  "operationKey",
  "type",
  "status",
  "requestFingerprint",
  "providerResourceId",
  "providerRequestId",
  "idempotencyKey",
  "amountMinor",
  "currency",
  "attemptCount",
  "leaseOwner",
  "leaseExpiresAt",
  "lastAttemptAt",
  "nextRetryAt",
  "completedAt",
  "lastErrorCode",
  "lastErrorMessage",
  "requestMetadata",
  "responseMetadata",
  "createdAt",
  "updatedAt",
  "providerAccountId",
  "credentialVersionId",
  "studioId",
  "paymentId",
  "refundId",
  "providerBillingAgreementId",
] as const

const safeDimensions = ["provider", "type", "status"] as const
const safeLinkColumns = [
  "providerAccountId",
  "credentialVersionId",
  "studioId",
  "paymentId",
  "refundId",
  "providerBillingAgreementId",
] as const

function bigintToNumber(value: bigint | number | null | undefined) {
  return Number(value ?? 0)
}

async function buildReport() {
  return prisma.$transaction(
    async (tx) => {
      // PostgreSQL enforces this for the whole transaction. Even if this
      // diagnostic grows later, the database will reject any accidental DDL
      // or data mutation.
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY")

      const existence = await tx.$queryRaw<Array<{ exists: boolean }>>`
        SELECT to_regclass('public."PaymentOperation"') IS NOT NULL AS exists
      `
      if (!existence[0]?.exists) {
        return {
          reportVersion: 1,
          targetLabel,
          table: "PaymentOperation",
          classification: "ABSENT",
          migrationBlocked: false,
          rowCount: 0,
          missingCanonicalColumns: [],
          observedColumns: [],
          redaction:
            "No row identifiers, provider resource IDs, request/response metadata, credential references, error text, or idempotency values are emitted.",
        }
      }

      const columns = await tx.$queryRaw<
        Array<{ columnName: string; dataType: string; nullable: "YES" | "NO" }>
      >`
        SELECT
          column_name AS "columnName",
          data_type AS "dataType",
          is_nullable AS "nullable"
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'PaymentOperation'
        ORDER BY ordinal_position
      `
      const columnNames = new Set(columns.map((column) => column.columnName))
      const missingCanonicalColumns = canonicalColumns.filter((column) => !columnNames.has(column))

      const countRows = await tx.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS count FROM public."PaymentOperation"
      `
      const rowCount = bigintToNumber(countRows[0]?.count)

      const countsBySafeDimension: Record<string, Array<{ value: string; count: number }>> = {}
      for (const dimension of safeDimensions) {
        if (!columnNames.has(dimension)) continue
        const rows = await tx.$queryRawUnsafe<Array<{ value: string; count: bigint }>>(
          `SELECT COALESCE("${dimension}"::text, '<null>') AS value, COUNT(*)::bigint AS count
           FROM public."PaymentOperation"
           GROUP BY COALESCE("${dimension}"::text, '<null>')
           ORDER BY value`
        )
        countsBySafeDimension[dimension] = rows.map((row) => ({
          value: row.value,
          count: bigintToNumber(row.count),
        }))
      }

      const nonNullLinkCounts: Record<string, number> = {}
      for (const column of safeLinkColumns) {
        if (!columnNames.has(column)) continue
        const rows = await tx.$queryRawUnsafe<Array<{ count: bigint }>>(
          `SELECT COUNT(*) FILTER (WHERE "${column}" IS NOT NULL)::bigint AS count
           FROM public."PaymentOperation"`
        )
        nonNullLinkCounts[column] = bigintToNumber(rows[0]?.count)
      }

      let createdAtRange: { earliest: string | null; latest: string | null } | undefined
      if (columnNames.has("createdAt")) {
        const rows = await tx.$queryRawUnsafe<Array<{ earliest: Date | null; latest: Date | null }>>(
          `SELECT MIN("createdAt") AS earliest, MAX("createdAt") AS latest
           FROM public."PaymentOperation"`
        )
        createdAtRange = {
          earliest: rows[0]?.earliest?.toISOString() || null,
          latest: rows[0]?.latest?.toISOString() || null,
        }
      }

      let fingerprintSummary:
        | { present: number; validSha256Hex: number; missingOrInvalid: number }
        | undefined
      if (columnNames.has("requestFingerprint")) {
        const rows = await tx.$queryRawUnsafe<
          Array<{ present: bigint; valid: bigint; invalid: bigint }>
        >(
          `SELECT
             COUNT(*) FILTER (WHERE "requestFingerprint" IS NOT NULL)::bigint AS present,
             COUNT(*) FILTER (WHERE "requestFingerprint" ~ '^[a-f0-9]{64}$')::bigint AS valid,
             COUNT(*) FILTER (
               WHERE "requestFingerprint" IS NULL
                  OR "requestFingerprint" !~ '^[a-f0-9]{64}$'
             )::bigint AS invalid
           FROM public."PaymentOperation"`
        )
        fingerprintSummary = {
          present: bigintToNumber(rows[0]?.present),
          validSha256Hex: bigintToNumber(rows[0]?.valid),
          missingOrInvalid: bigintToNumber(rows[0]?.invalid),
        }
      }

      let attemptSummary: { minimum: number | null; maximum: number | null; negative: number } | undefined
      if (columnNames.has("attemptCount")) {
        const rows = await tx.$queryRawUnsafe<
          Array<{ minimum: number | null; maximum: number | null; negative: bigint }>
        >(
          `SELECT
             MIN("attemptCount") AS minimum,
             MAX("attemptCount") AS maximum,
             COUNT(*) FILTER (WHERE "attemptCount" < 0)::bigint AS negative
           FROM public."PaymentOperation"`
        )
        attemptSummary = {
          minimum: rows[0]?.minimum ?? null,
          maximum: rows[0]?.maximum ?? null,
          negative: bigintToNumber(rows[0]?.negative),
        }
      }

      const canonical = missingCanonicalColumns.length === 0
      const classification = canonical
        ? rowCount === 0
          ? "CANONICAL_EMPTY"
          : "CANONICAL_POPULATED"
        : rowCount === 0
          ? "LEGACY_EMPTY_INCOMPATIBLE"
          : "LEGACY_POPULATED_INCOMPATIBLE"

      return {
        reportVersion: 1,
        targetLabel,
        table: "PaymentOperation",
        classification,
        migrationBlocked: !canonical,
        rowCount,
        missingCanonicalColumns,
        observedColumns: columns,
        countsBySafeDimension,
        nonNullLinkCounts,
        createdAtRange,
        fingerprintSummary,
        attemptSummary,
        redaction:
          "No row identifiers, provider resource IDs, request/response metadata, credential references, error text, or idempotency values are emitted.",
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
  )
}

buildReport()
  .then((report) => {
    console.log(JSON.stringify(report, null, 2))
    if (report.migrationBlocked) process.exitCode = 2
  })
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
