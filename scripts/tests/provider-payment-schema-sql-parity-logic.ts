import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8")
const sql = readFileSync(join(root, "prisma/sql/add_provider_agnostic_payments.sql"), "utf8")
const providerNeutralMarkerSql = readFileSync(
  join(root, "prisma/sql/allow_provider_neutral_stripe_processor_markers.sql"),
  "utf8"
)

const providers = [
  "STRIPE",
  "RYFT",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL",
  "PAYPAL_BRAINTREE",
  "CHECKOUT_COM",
  "ADYEN",
  "WORLDPAY",
  "SUMUP",
] as const

const providerNeutralPaymentOrigins = ["CREDIT_PURCHASE", "MEMBERSHIP", "VAULT", "MANUAL"] as const

for (const tableName of ["ClientBookingPlan", "VaultSubscriber", "PaymentRefund"]) {
  assert.match(
    sql,
    new RegExp(
      `${tableName}_stripeProcessor_check[\\s\\S]*?CHECK \\(\"stripeProcessor\" IN \\('PRIMARY', 'BACKUP', 'PROVIDER_NEUTRAL'\\)\\) NOT VALID`
    ),
    `${tableName} must allow the provider-neutral authority marker before new settlements write it`
  )
  assert.match(
    providerNeutralMarkerSql,
    new RegExp(
      `${tableName}_stripeProcessor_check[\\s\\S]*?CHECK \\(\"stripeProcessor\" IN \\('PRIMARY', 'BACKUP', 'PROVIDER_NEUTRAL'\\)\\) NOT VALID[\\s\\S]*?VALIDATE CONSTRAINT \"${tableName}_stripeProcessor_check\"`
    ),
    `${tableName} must have an incremental, validated provider-neutral compatibility migration`
  )
}

const enumNames = [
  "PaymentProvider",
  "PaymentProviderEnvironment",
  "PaymentProviderAccountOwnership",
  "PaymentProviderConnectionType",
  "PaymentProviderAccountStatus",
  "PaymentProviderCredentialStatus",
  "PaymentProviderCapability",
  "PaymentProviderCapabilityStatus",
  "PaymentRoutePurpose",
  "PaymentRouteStatus",
  "ProviderReferenceStatus",
  "StoredPaymentMandateUsage",
  "StoredPaymentMandateStatus",
  "ProviderBillingMode",
  "ProviderBillingAgreementStatus",
  "PaymentOperationType",
  "PaymentOperationStatus",
  "PaymentDisputeStatus",
  "ProviderWebhookEndpointStatus",
  "ProviderWebhookEventStatus",
] as const

const modelColumns: Record<string, string[]> = {
  PaymentProviderAccount: [
    "id", "provider", "environment", "externalMerchantAccountId", "label", "ownership",
    "connectionType", "status", "acceptsNewPayments", "defaultCurrency", "supportedCurrencies",
    "rawCapabilities", "metadata", "lastValidatedAt", "lastHealthAt", "disabledAt", "createdAt",
    "updatedAt", "studioId",
  ],
  PaymentProviderCredentialVersion: [
    "id", "version", "authScheme", "credentialRef", "publicConfig", "status", "validFrom",
    "expiresAt", "revokedAt", "lastValidatedAt", "oauthRefreshLeaseOwner",
    "oauthRefreshLeaseExpiresAt", "oauthRefreshedAt", "oauthRefreshFailedAt",
    "oauthRefreshFailureCode", "createdByUserId", "createdAt", "updatedAt", "providerAccountId",
  ],
  PaymentProviderAccountCapability: [
    "id", "capability", "status", "verifiedAt", "details", "createdAt", "updatedAt",
    "providerAccountId",
  ],
  PaymentRoute: [
    "id", "locationScopeKey", "currency", "purpose", "environment", "version", "status",
    "requiredCapabilities", "effectiveFrom", "effectiveUntil", "activatedAt", "activatedByUserId",
    "retiredAt", "retiredByUserId", "configSnapshot", "createdAt", "updatedAt", "studioId",
    "locationId", "providerAccountId",
  ],
  ProviderCustomer: [
    "id", "externalCustomerId", "status", "emailSnapshot", "metadata", "createdAt", "updatedAt",
    "providerAccountId", "studioId", "clientId",
  ],
  ProviderPaymentMethod: [
    "id", "externalPaymentMethodId", "type", "status", "brand", "last4", "expiryMonth",
    "expiryYear", "providerFingerprint", "reusable", "isDefault", "revokedAt", "deletedAt",
    "metadata", "createdAt", "updatedAt", "providerAccountId", "providerCustomerId", "studioId",
    "clientId", "createdFromPaymentId",
  ],
  StoredPaymentMandate: [
    "id", "externalMandateId", "usage", "status", "initialProviderTransactionId", "schemeReference",
    "networkTransactionId", "consentVersion", "consentSource", "termsUrl", "termsTextHash", "evidence",
    "consentedAt", "revokedAt", "expiresAt", "createdAt", "updatedAt", "providerAccountId",
    "providerCustomerId", "providerPaymentMethodId", "studioId", "clientId", "initialPaymentId",
    "supersededById",
  ],
  ProviderBillingAgreement: [
    "id", "version", "billingMode", "externalSubscriptionId", "status", "effectiveFrom",
    "effectiveUntil", "currentPeriodStart", "currentPeriodEnd", "cancelAtPeriodEnd", "canceledAt",
    "metadata", "createdAt", "updatedAt", "providerAccountId", "providerCustomerId",
    "providerPaymentMethodId", "storedPaymentMandateId", "studioId", "clientBookingPlanId",
    "vaultSubscriberId", "vaultBundleSubscriptionId",
  ],
  PaymentOperation: [
    "id", "operationKey", "type", "status", "requestFingerprint", "providerResourceId",
    "providerRequestId", "idempotencyKey", "amountMinor", "currency", "attemptCount", "leaseOwner",
    "leaseExpiresAt", "lastAttemptAt", "nextRetryAt", "completedAt", "lastErrorCode",
    "lastErrorMessage", "requestMetadata", "responseMetadata", "createdAt", "updatedAt",
    "providerAccountId", "credentialVersionId", "studioId", "paymentId", "refundId",
    "providerBillingAgreementId",
  ],
  PaymentOperationAttempt: [
    "id", "attemptNumber", "status", "providerRequestId", "providerResourceId", "startedAt",
    "completedAt", "errorCode", "errorMessage", "responseMetadata", "createdAt", "operationId",
  ],
  PaymentDispute: [
    "id", "providerDisputeId", "providerPaymentId", "status", "providerStatus",
    "providerEventType", "amountMinor", "currency", "reason", "evidenceDueAt", "openedAt",
    "closedAt", "lastProviderEventId", "lastProviderEventCreatedAt", "metadata", "createdAt",
    "updatedAt", "providerAccountId", "studioId", "paymentId",
  ],
  ProviderWebhookEndpoint: [
    "id", "externalEndpointId", "signingSecretRef", "secretVersion", "status", "subscribedEvents",
    "lastVerifiedAt", "disabledAt", "createdAt", "updatedAt", "providerAccountId",
  ],
  ProviderWebhookEvent: [
    "id", "providerEventId", "eventType", "payload", "requestId", "status", "attemptCount",
    "nextAttemptAt", "leaseOwner", "leaseExpiresAt", "providerCreatedAt", "receivedAt", "processedAt",
    "lastErrorCode", "lastErrorMessage", "createdAt", "updatedAt", "endpointId", "providerAccountId",
    "studioId",
  ],
}

assert.match(
  schemaBlock("model", "Studio"),
  /paymentDisputes\s+PaymentDispute\[\]/,
  "Studio must retain its dispute ledger relation",
)
assert.match(
  schemaBlock("model", "Payment"),
  /disputes\s+PaymentDispute\[\]/,
  "Payment must retain its dispute ledger relation",
)
assert.match(
  schemaBlock("model", "PaymentProviderAccount"),
  /disputes\s+PaymentDispute\[\]/,
  "provider accounts must retain their dispute ledger relation",
)

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function schemaBlock(kind: "enum" | "model", name: string) {
  const match = schema.match(new RegExp(`(?:^|\\n)${kind} ${escapeRegex(name)} \\{([\\s\\S]*?)\\n\\}`, "m"))
  assert.ok(match, `Prisma ${kind} ${name} should exist`)
  return match[1]
}

function enumValuesFromSchema(name: string) {
  return schemaBlock("enum", name)
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter(Boolean)
}

function enumValuesFromSql(name: string) {
  const match = sql.match(
    new RegExp(`CREATE TYPE "${escapeRegex(name)}" AS ENUM \\(([\\s\\S]*?)\\);`)
  )
  assert.ok(match, `SQL enum ${name} should exist`)
  return [...match[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1])
}

for (const enumName of enumNames) {
  assert.deepEqual(
    enumValuesFromSql(enumName),
    enumValuesFromSchema(enumName),
    `${enumName} values and ordering should match Prisma exactly`,
  )
}
assert.deepEqual(enumValuesFromSchema("PaymentProvider"), [...providers])

const paymentOriginValues = enumValuesFromSchema("PaymentOrigin")
for (const origin of providerNeutralPaymentOrigins) {
  assert.ok(paymentOriginValues.includes(origin), `PaymentOrigin.${origin} should exist in Prisma`)
  assert.match(
    sql,
    new RegExp(`ALTER TYPE "PaymentOrigin" ADD VALUE IF NOT EXISTS '${origin}';`),
    `SQL should add PaymentOrigin.${origin} without rewriting existing rows`,
  )
}

for (const [modelName, expectedColumns] of Object.entries(modelColumns)) {
  const model = schemaBlock("model", modelName)
  const tableMatch = sql.match(
    new RegExp(`CREATE TABLE IF NOT EXISTS "${escapeRegex(modelName)}" \\(([\\s\\S]*?)\\n\\);`)
  )
  assert.ok(tableMatch, `SQL table ${modelName} should exist`)

  for (const column of expectedColumns) {
    assert.match(model, new RegExp(`(?:^|\\n)\\s*${escapeRegex(column)}\\s+`), `${modelName}.${column} should exist in Prisma`)
    assert.match(tableMatch[1], new RegExp(`"${escapeRegex(column)}"\\s+`), `${modelName}.${column} should exist in SQL`)
  }
}

const populatedTableColumns: Record<string, string[]> = {
  Payment: [
    "amountMinor", "provider", "providerSessionId", "providerTransactionId", "providerChargeId",
    "providerAccountId", "paymentRouteId", "locationId", "providerCustomerRefId",
    "providerPaymentMethodRefId", "settledAt",
  ],
  PaymentRefund: [
    "provider", "providerRefundId", "providerIdempotencyKey", "lastProviderEventId",
    "lastProviderEventCreatedAt", "providerAccountId",
  ],
  MembershipBillingAttempt: ["paymentOperationId", "providerBillingAgreementId"],
}

for (const [tableName, columns] of Object.entries(populatedTableColumns)) {
  const model = schemaBlock("model", tableName)
  const alterMatch = sql.match(
    new RegExp(`ALTER TABLE "${escapeRegex(tableName)}"([\\s\\S]*?);`),
  )
  assert.ok(alterMatch, `SQL should alter populated table ${tableName}`)
  for (const column of columns) {
    assert.match(
      model,
      new RegExp(`(?:^|\\n)\\s*${escapeRegex(column)}\\s+[^\\n]*\\?`),
      `${tableName}.${column} must remain nullable in Prisma for existing rows`,
    )
    const definition = alterMatch[1].match(
      new RegExp(`ADD COLUMN IF NOT EXISTS "${escapeRegex(column)}"\\s+([^,;\\n]+)`),
    )
    assert.ok(definition, `${tableName}.${column} should be added by SQL`)
    assert.doesNotMatch(definition[1], /\bNOT NULL\b|\bDEFAULT\b/, `${tableName}.${column} must be nullable and have no SQL default`)
  }
}

assert.match(
  sql,
  /CREATE TRIGGER "Payment_settledAt_on_success"[\s\S]*BEFORE UPDATE OF "status" ON "Payment"[\s\S]*setPaymentSettledAtOnSuccess/,
  "the first successful Payment status transition must capture its settlement time"
)
assert.match(
  sql,
  /NEW\."settledAt" IS NULL[\s\S]*NEW\."status" IN \('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'\)[\s\S]*OLD\."status" NOT IN/,
  "settlement time must be immutable across success replays and later refunds"
)

assert.doesNotMatch(
  sql,
  /ADD COLUMN IF NOT EXISTS "provider"[^,;\n]*\bDEFAULT\b/,
  "legacy rows must not receive a silent payment-provider default",
)

console.log("provider payment Prisma/SQL parity logic passed")
