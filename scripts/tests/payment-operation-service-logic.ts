import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assertProviderPaymentReplayMatchesRequest,
  assertStudioOperationReplayAccount,
  paymentStatusForOperationStatus,
  type StoredProviderPaymentReplay,
} from "../../src/lib/payments/payment-operation-service"
import { fingerprintPaymentOperation } from "../../src/lib/payments/payment-operations"

assert.equal(paymentStatusForOperationStatus("RESERVED"), "PENDING")
assert.equal(paymentStatusForOperationStatus("IN_PROGRESS"), "PROCESSING")
assert.equal(paymentStatusForOperationStatus("REQUIRES_ACTION"), "PROCESSING")
assert.equal(paymentStatusForOperationStatus("OUTCOME_UNKNOWN"), "PROCESSING")
assert.equal(paymentStatusForOperationStatus("SUCCEEDED"), "SUCCEEDED")
assert.equal(paymentStatusForOperationStatus("TERMINAL_FAILED"), "FAILED")

assert.doesNotThrow(() =>
  assertStudioOperationReplayAccount({
    existingStudioId: "studio_1",
    requestedStudioId: "studio_1",
    existingProviderAccountId: "account_old",
    requestedProviderAccountId: "account_old",
    existingOperationKey: "booking:attempt_1",
    requestedOperationKey: "booking:attempt_1",
  })
)
assert.throws(
  () =>
    assertStudioOperationReplayAccount({
      existingStudioId: "studio_1",
      requestedStudioId: "studio_1",
      existingProviderAccountId: "account_old",
      requestedProviderAccountId: "account_new",
      existingOperationKey: "booking:attempt_1",
      requestedOperationKey: "booking:attempt_1",
    }),
  /already pinned to a different provider account/,
  "the same business attempt must not move to a new account after a route switch"
)
assert.doesNotThrow(
  () =>
    assertStudioOperationReplayAccount({
      existingStudioId: "studio_1",
      requestedStudioId: "studio_1",
      existingProviderAccountId: "account_old",
      requestedProviderAccountId: "account_new",
      existingOperationKey: "booking:attempt_1",
      requestedOperationKey: "booking:attempt_1",
      allowPinnedProviderAccount: true,
    }),
  "checkout reservation races may converge on the account pinned by the first writer"
)

const replayRequest = {
  studioId: "studio_1",
  clientId: "client_1",
  locationId: "location_1",
  amountMinor: 2500,
  currency: "EUR",
  description: "Class pack",
  origin: "CREDIT_PURCHASE",
  collectionMethod: "ONLINE",
  operationType: "CREATE_PAYMENT",
  operationKey: "credit-purchase:studio_1:attempt_1",
  request: {
    version: 1,
    studioId: "studio_1",
    clientId: "client_1",
    amountMinor: 2500,
    currency: "eur",
    attemptId: "attempt_1",
  },
} as const
const storedReplay: StoredProviderPaymentReplay = {
  id: "operation_1",
  studioId: "studio_1",
  providerAccountId: "account_old",
  credentialVersionId: "credential_old",
  operationKey: replayRequest.operationKey,
  requestFingerprint: fingerprintPaymentOperation(replayRequest.request),
  type: "CREATE_PAYMENT",
  status: "REQUIRES_ACTION",
  idempotencyKey: replayRequest.operationKey,
  amountMinor: 2500,
  currency: "eur",
  payment: {
    id: "payment_1",
    studioId: "studio_1",
    clientId: "client_1",
    status: "PROCESSING",
    amount: 2500,
    amountMinor: 2500,
    currency: "eur",
    description: "Class pack",
    origin: "CREDIT_PURCHASE",
    collectionMethod: "ONLINE",
    locationId: "location_1",
    providerAccountId: "account_old",
    paymentRouteId: "route_old",
    bookingSettlementPlanHash: null,
    providerCustomerRefId: null,
    providerPaymentMethodRefId: null,
    merchOrder: null,
  },
}
assert.doesNotThrow(() =>
  assertProviderPaymentReplayMatchesRequest({
    existing: storedReplay,
    requested: replayRequest,
  })
)
assert.throws(
  () =>
    assertProviderPaymentReplayMatchesRequest({
      existing: storedReplay,
      requested: {
        ...replayRequest,
        request: { ...replayRequest.request, amountMinor: 2600 },
      },
    }),
  /different request/,
  "a reused operation key with a changed fingerprint must fail before rerouting"
)

const source = readFileSync(
  join(process.cwd(), "src/lib/payments/payment-operation-service.ts"),
  "utf8"
)
assert.match(
  source,
  /payment\.create\([\s\S]*providerAccountId:[\s\S]*paymentRouteId:[\s\S]*locationId:/,
  "new provider payments must pin account, route, and location before the remote call"
)
assert.match(
  source,
  /paymentOperation\.findFirst\([\s\S]*studioId: input\.studioId[\s\S]*operationKey: reservation\.operationKey/,
  "replays must be looked up across the whole studio rather than only the newly selected account"
)
assert.match(
  source,
  /findProviderPaymentOperationReplay[\s\S]*studioId: input\.studioId[\s\S]*operationKey: identity\.operationKey[\s\S]*assertProviderPaymentReplayMatchesRequest/,
  "checkout replay lookup must validate the studio-wide key and fingerprint without consulting the current route"
)

const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8")
const sql = readFileSync(
  join(process.cwd(), "prisma/sql/add_provider_agnostic_payments.sql"),
  "utf8"
)
assert.match(
  schema,
  /@@unique\(\[studioId, operationKey\]\)/,
  "Prisma must enforce one business operation key per studio"
)
assert.match(
  sql,
  /PaymentOperation_studioId_operationKey_key"[\s\S]*ON "PaymentOperation"\("studioId", "operationKey"\)/,
  "SQL must enforce the studio-wide operation key under concurrent route-switch retries"
)
assert.match(
  sql,
  /HAVING COUNT\(\*\) > 1[\s\S]*studio-scoped operation keys are duplicated/,
  "rollout must fail closed instead of picking among pre-existing duplicated attempts"
)
assert.match(
  source,
  /paymentOperation\.create\([\s\S]*requestFingerprint:[\s\S]*idempotencyKey:/,
  "new provider payments must reserve a fingerprinted operation before the remote call"
)
assert.match(
  source,
  /OUTCOME_UNKNOWN[\s\S]*PROCESSING/,
  "ambiguous provider outcomes must remain processing rather than failed"
)
assert.match(
  source,
  /operation\.status === "SUCCEEDED"[\s\S]*cannot be regressed/,
  "succeeded operations must never regress from delayed provider events"
)
assert.match(
  source,
  /setupPaymentOperation:[\s\S]*credentialVersion:[\s\S]*setupPaymentOperationId: mandate\.setupPaymentOperationId[\s\S]*setupOperation: mandate\.setupPaymentOperation/,
  "setup-backed replacement mandates must retain their canonical operation proof at the final payment reservation gate"
)
assert.match(
  source,
  /assertStoredPaymentAuthority\([\s\S]*providerAccountScopeId:[\s\S]*externalProviderCustomerId:[\s\S]*externalProviderPaymentMethodId:/,
  "setup-backed authority must be rechecked against the exact account, customer, and method scope"
)
assert.match(
  source,
  /Boolean\(mandate\.initialPaymentId\)[\s\S]*mandate\.initialPayment\?\.providerAccountId[\s\S]*mandate\.initialProviderTransactionId/,
  "initial-payment-only identity checks must not reject an exact setup-backed mandate"
)

console.log("provider payment operation service safety passed")
