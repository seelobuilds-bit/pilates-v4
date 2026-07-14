import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8")
const sql = readFileSync(
  join(root, "prisma/sql/add_provider_neutral_payment_foundation.sql"),
  "utf8"
)
const verifier = readFileSync(join(root, "scripts/verify-sql-rls-readiness.ts"), "utf8")

const enumNames = [
  "PaymentProvider",
  "PaymentAccountStatus",
  "PaymentMethodReferenceStatus",
  "PaymentOperationType",
  "PaymentOperationStatus",
  "PaymentWebhookEventStatus",
  "StoredCredentialUsage",
  "StoredPaymentConsentStatus",
] as const

const newModelNames = [
  "PaymentAccount",
  "PaymentCustomer",
  "PaymentMethodReference",
  "PaymentOperation",
  "PaymentWebhookEvent",
  "StoredPaymentConsent",
] as const

const existingModelFields = {
  Studio: ["paymentProvider", "paymentProviderUpdatedAt"],
  ClientBookingPlan: [
    "paymentProvider",
    "providerAccountScopeId",
    "providerCustomerId",
    "providerPaymentMethodId",
    "initialProviderPaymentId",
  ],
  Payment: [
    "provider",
    "providerAccountScopeId",
    "providerPaymentSessionId",
    "providerTransactionId",
    "providerCustomerId",
    "providerPaymentMethodId",
    "checkoutContext",
  ],
  PaymentRefund: [
    "provider",
    "providerAccountScopeId",
    "providerRefundId",
    "providerEventId",
  ],
  VaultEnrollment: [
    "paymentProvider",
    "providerAccountScopeId",
    "providerCustomerId",
    "providerPaymentMethodId",
    "initialProviderPaymentId",
    "lastBillingAttemptAt",
    "billingInProgress",
    "billingAttemptCount",
    "nextBillingRetryAt",
    "billingFailureMessage",
  ],
  VaultSubscriber: [
    "paymentProvider",
    "providerAccountScopeId",
    "providerCustomerId",
    "providerPaymentMethodId",
    "initialProviderPaymentId",
    "lastBillingAttemptAt",
    "billingInProgress",
    "billingAttemptCount",
    "nextBillingRetryAt",
    "billingFailureMessage",
  ],
} as const

type ParsedField = {
  name: string
  type: string
  optional: boolean
  attributes: string
}

type ExpectedIndex = {
  name?: string
  table: string
  fields: string[]
  unique: boolean
}

function block(source: string, kind: "model" | "enum", name: string) {
  const match = source.match(new RegExp(`^${kind} ${name} \\{([\\s\\S]*?)^\\}`, "m"))
  assert.ok(match, `expected ${kind} ${name}`)
  return match[1]
}

function normalizeSqlDefinition(value: string) {
  return value.replace(/,$/, "").replace(/\s+/g, " ").trim()
}

const allModelNames = new Set(
  Array.from(schema.matchAll(/^model\s+(\w+)\s+\{/gm), (match) => match[1])
)
const enumNameSet = new Set<string>(enumNames)

function prismaFields(modelName: string) {
  const fields = new Map<string, ParsedField>()
  for (const rawLine of block(schema, "model", modelName).split("\n")) {
    const line = rawLine.trim()
    if (!line || line.startsWith("//") || line.startsWith("@@")) continue
    const match = line.match(/^(\w+)\s+([A-Za-z]\w*)(\?|\[\])?\s*(.*)$/)
    if (!match) continue
    const [, name, type, modifier = "", attributes] = match
    if (modifier === "[]" || allModelNames.has(type)) continue
    fields.set(name, { name, type, optional: modifier === "?", attributes })
  }
  return fields
}

function expectedColumnDefinition(field: ParsedField) {
  const sqlType =
    field.type === "String"
      ? "TEXT"
      : field.type === "Int"
        ? "INTEGER"
        : field.type === "Boolean"
          ? "BOOLEAN"
          : field.type === "DateTime"
            ? "TIMESTAMP(3)"
            : field.type === "Json"
              ? "JSONB"
              : enumNameSet.has(field.type)
                ? `"${field.type}"`
                : null
  assert.ok(sqlType, `unsupported Prisma scalar ${field.type} on ${field.name}`)

  let definition = sqlType
  if (!field.optional) definition += " NOT NULL"

  if (field.attributes.includes("@default(now())")) {
    definition += " DEFAULT CURRENT_TIMESTAMP"
  } else if (!field.attributes.includes("@default(cuid())")) {
    const defaultMatch = field.attributes.match(/@default\(([^)]+)\)/)
    if (defaultMatch) {
      const value = defaultMatch[1]
      if (value.startsWith('"')) definition += ` DEFAULT '${JSON.parse(value)}'`
      else if (enumNameSet.has(field.type)) definition += ` DEFAULT '${value}'`
      else definition += ` DEFAULT ${value}`
    }
  }

  return definition
}

function sqlCreateTableColumns(table: string) {
  const tableMatch = sql.match(
    new RegExp(`CREATE TABLE IF NOT EXISTS "${table}" \\(([\\s\\S]*?)^\\);`, "m")
  )
  assert.ok(tableMatch, `expected CREATE TABLE for ${table}`)
  const columns = new Map<string, string>()
  for (const match of tableMatch[1].matchAll(/^\s+"([^"]+)"\s+(.+)$/gm)) {
    columns.set(match[1], normalizeSqlDefinition(match[2]))
  }
  return columns
}

for (const enumName of enumNames) {
  const prismaValues = block(schema, "enum", enumName)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
  const sqlEnum = sql.match(new RegExp(`CREATE TYPE "${enumName}" AS ENUM \\(([^;]+)\\);`))
  assert.ok(sqlEnum, `rollout SQL should create enum ${enumName}`)
  const sqlValues = Array.from(sqlEnum[1].matchAll(/'([^']+)'/g), (match) => match[1])
  assert.deepEqual(sqlValues, prismaValues, `${enumName} values should match Prisma exactly`)
  assert.match(
    sql,
    new RegExp(`typname = '${enumName}'`),
    `${enumName} creation should be idempotently guarded`
  )
}

for (const modelName of newModelNames) {
  const expected = new Map(
    Array.from(prismaFields(modelName), ([name, field]) => [name, expectedColumnDefinition(field)])
  )
  assert.deepEqual(
    sqlCreateTableColumns(modelName),
    expected,
    `${modelName} SQL columns, types, nullability, and defaults should match Prisma`
  )
  assert.match(
    sql,
    new RegExp(`CONSTRAINT "${modelName}_pkey" PRIMARY KEY \\(\\"id\\"\\)`),
    `${modelName} should preserve its Prisma primary key`
  )
}

for (const [modelName, fieldNames] of Object.entries(existingModelFields)) {
  const alter = sql.match(new RegExp(`ALTER TABLE "${modelName}"([\\s\\S]*?);`))
  assert.ok(alter, `expected ALTER TABLE for ${modelName}`)
  const actual = new Map<string, string>()
  for (const match of alter[1].matchAll(/ADD COLUMN IF NOT EXISTS "([^"]+)"\s+([^,;]+)/g)) {
    actual.set(match[1], normalizeSqlDefinition(match[2]))
  }
  const fields = prismaFields(modelName)
  const expected = new Map(
    fieldNames.map((fieldName) => {
      const field = fields.get(fieldName)
      assert.ok(field, `expected Prisma field ${modelName}.${fieldName}`)
      return [fieldName, expectedColumnDefinition(field)]
    })
  )
  assert.deepEqual(
    actual,
    expected,
    `${modelName} additive SQL columns, types, nullability, and defaults should match Prisma`
  )
}

function prismaIdentifier(table: string, fields: string[], suffix: "_idx" | "_key" | "_fkey") {
  const full = `${table}_${fields.join("_")}${suffix}`
  return full.length <= 63 ? full : `${full.slice(0, 63 - suffix.length)}${suffix}`
}

function modelIndexes(modelName: string): ExpectedIndex[] {
  return Array.from(
    block(schema, "model", modelName).matchAll(/@@(unique|index)\(\[([^\]]+)\]\)/g),
    (match) => ({
      table: modelName,
      fields: match[2].split(",").map((field) => field.trim()),
      unique: match[1] === "unique",
    })
  )
}

const expectedIndexes: ExpectedIndex[] = [
  ...newModelNames.flatMap(modelIndexes),
  {
    table: "ClientBookingPlan",
    fields: ["paymentProvider", "providerAccountScopeId"],
    unique: false,
  },
  {
    table: "Payment",
    fields: ["provider", "providerAccountScopeId", "providerPaymentSessionId"],
    unique: true,
  },
  {
    table: "PaymentRefund",
    fields: ["provider", "providerAccountScopeId", "providerRefundId"],
    unique: true,
  },
  {
    table: "VaultEnrollment",
    fields: ["paymentProvider", "subscriptionStatus", "nextBillingDate"],
    unique: false,
  },
  {
    table: "VaultEnrollment",
    fields: ["paymentProvider", "providerAccountScopeId"],
    unique: false,
  },
  {
    table: "VaultSubscriber",
    fields: ["paymentProvider", "providerAccountScopeId"],
    unique: false,
  },
  {
    name: "VaultSubscriber_provider_initialPayment_key",
    table: "VaultSubscriber",
    fields: ["paymentProvider", "providerAccountScopeId", "initialProviderPaymentId"],
    unique: true,
  },
]

const actualIndexes = Array.from(
  sql.matchAll(
    /CREATE (UNIQUE )?INDEX CONCURRENTLY IF NOT EXISTS "([^"]+)"\s+ON "([^"]+)"\(([^)]+)\);/g
  ),
  (match) => ({
    name: match[2],
    table: match[3],
    fields: Array.from(match[4].matchAll(/"([^"]+)"/g), (field) => field[1]),
    unique: Boolean(match[1]),
  })
).sort((left, right) => left.name.localeCompare(right.name))

const normalizedExpectedIndexes = expectedIndexes
  .map((index) => ({
    name:
      index.name || prismaIdentifier(index.table, index.fields, index.unique ? "_key" : "_idx"),
    ...index,
  }))
  .sort((left, right) => left.name.localeCompare(right.name))

assert.deepEqual(
  actualIndexes,
  normalizedExpectedIndexes,
  "rollout SQL indexes should match every new Prisma unique/index definition"
)
assert.ok(
  actualIndexes.every((index) => index.name.length <= 63),
  "rollout SQL should never rely on PostgreSQL's lossy identifier truncation"
)
assert.doesNotMatch(sql, /CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/, "indexes must be online-safe")

const expectedForeignKeys = newModelNames.flatMap((modelName) =>
  Array.from(
    block(schema, "model", modelName).matchAll(
      /^\s*\w+\s+(\w+)\??\s+@relation\(fields: \[([^\]]+)\], references: \[([^\]]+)\], onDelete: (\w+)\)/gm
    ),
    (match) => {
      const fields = match[2].split(",").map((field) => field.trim())
      return {
        name: prismaIdentifier(modelName, fields, "_fkey"),
        table: modelName,
        fields,
        referencedTable: match[1],
        referencedFields: match[3].split(",").map((field) => field.trim()),
        onDelete: match[4] === "SetNull" ? "SET NULL" : match[4].toUpperCase(),
        onUpdate: "CASCADE",
      }
    }
  )
)

const actualForeignKeys = Array.from(
  sql.matchAll(
    /ALTER TABLE "([^"]+)" ADD CONSTRAINT "([^"]+)" FOREIGN KEY \(([^)]+)\) REFERENCES "([^"]+)"\(([^)]+)\) ON DELETE (CASCADE|SET NULL|RESTRICT|NO ACTION) ON UPDATE (CASCADE|SET NULL|RESTRICT|NO ACTION) NOT VALID;/g
  ),
  (match) => ({
    name: match[2],
    table: match[1],
    fields: Array.from(match[3].matchAll(/"([^"]+)"/g), (field) => field[1]),
    referencedTable: match[4],
    referencedFields: Array.from(match[5].matchAll(/"([^"]+)"/g), (field) => field[1]),
    onDelete: match[6],
    onUpdate: match[7],
  })
)

const byName = <T extends { name: string }>(values: T[]) =>
  [...values].sort((left, right) => left.name.localeCompare(right.name))

assert.deepEqual(
  byName(actualForeignKeys),
  byName(expectedForeignKeys),
  "rollout SQL foreign keys should match every new Prisma relation"
)
for (const foreignKey of expectedForeignKeys) {
  assert.match(
    sql,
    new RegExp(`VALIDATE CONSTRAINT "${foreignKey.name}"`),
    `${foreignKey.name} should be validated after its online-safe creation`
  )
  assert.match(
    verifier,
    new RegExp(foreignKey.name),
    `${foreignKey.name} should be covered by deployment readiness probes`
  )
}

assert.doesNotMatch(
  sql,
  /^\s*UPDATE\s+"(?:ClientBookingPlan|Payment|PaymentRefund|VaultEnrollment|VaultSubscriber)"/m,
  "foundation DDL must not perform an unbounded historical-row backfill"
)
assert.match(sql, /SET lock_timeout = '5s'/)
assert.match(sql, /SET statement_timeout = '30min'/)
assert.ok(
  sql.indexOf("COMMIT;") < sql.indexOf("INDEX CONCURRENTLY"),
  "concurrent indexes must be outside the additive DDL transaction"
)

for (const table of newModelNames) {
  assert.match(
    sql,
    new RegExp(`ALTER TABLE public\\."${table}" ENABLE ROW LEVEL SECURITY;`),
    `${table} should enable RLS before rollout completion`
  )
  assert.match(
    sql,
    new RegExp(`REVOKE ALL PRIVILEGES ON TABLE public\\."${table}" FROM PUBLIC;`),
    `${table} should revoke PUBLIC table privileges`
  )
  assert.match(verifier, new RegExp(`"${table}"`), `${table} should be grant-audited`)
}
assert.match(sql, /ARRAY\['anon', 'authenticated'\]/)
assert.doesNotMatch(sql, /FROM anon, authenticated;/)

console.log(
  `Ryft schema/SQL parity passed: ${enumNames.length} enums, ${newModelNames.length} new models, ${actualIndexes.length} indexes, and ${actualForeignKeys.length} foreign keys`
)
