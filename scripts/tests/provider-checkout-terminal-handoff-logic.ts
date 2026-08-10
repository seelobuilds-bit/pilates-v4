import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
  ProviderTerminalSettlementError,
  providerOperationNeedsDurableTerminalSettlement,
  providerSettlementRetryClearData,
  settleTerminalProviderCheckoutDurably,
  type ProviderTerminalSettlementDependencies,
} from "../../src/lib/payments/provider-settlement-retry"

const operation = {
  id: "checkout_operation_1",
  type: "CREATE_PAYMENT",
  status: "SUCCEEDED",
  requestMetadata: {
    version: 1,
    purpose: "BOOKING",
    clientReturnUrl: "https://booking.current.test/complete",
    clientCancelUrl: null,
    locationId: "location_1",
  },
}

function dependencies(input: { settlementFails?: boolean; markerFails?: boolean }) {
  const events: string[] = []
  let markedOperation: unknown = null
  const value: ProviderTerminalSettlementDependencies = {
    settle: async (settled) => {
      events.push("settle")
      assert.deepEqual(settled, operation)
      if (input.settlementFails) throw new Error("entitlement failed")
    },
    mark: async (marked) => {
      events.push("mark")
      markedOperation = marked.operation
      if (input.markerFails) throw new Error("marker failed")
    },
    clear: async (cleared) => {
      events.push("clear")
      assert.deepEqual(cleared, operation)
    },
  }
  return { value, events, markedOperation: () => markedOperation }
}

async function main() {
  for (const type of ["CREATE_PAYMENT", "CHARGE_SAVED_METHOD"]) {
    for (const status of ["SUCCEEDED", "TERMINAL_FAILED", "CANCELED"]) {
      assert.equal(
        providerOperationNeedsDurableTerminalSettlement({ type, status }),
        true,
        `${type} ${status} must be recoverable after an outcome-write crash`
      )
    }
  }
  assert.equal(
    providerOperationNeedsDurableTerminalSettlement({
      type: "CHARGE_SAVED_METHOD",
      status: "REQUIRES_ACTION",
    }),
    false,
    "action-required saved-method operations use their separate nonterminal cleanup"
  )
  assert.equal(
    providerOperationNeedsDurableTerminalSettlement({
      type: "CONFIRM_PAYMENT",
      status: "SUCCEEDED",
    }),
    false,
    "an unclassified financial operation must not enter the checkout fulfillment dispatcher"
  )

  const success = dependencies({})
  await settleTerminalProviderCheckoutDurably(
    { operation },
    success.value
  )
  assert.deepEqual(success.events, ["settle", "clear"])

  const retry = dependencies({ settlementFails: true })
  await assert.rejects(
    () =>
      settleTerminalProviderCheckoutDurably(
        { operation, now: new Date("2026-08-05T00:00:00.000Z") },
        retry.value
      ),
    (error: unknown) => {
      assert.ok(error instanceof ProviderTerminalSettlementError)
      assert.equal(error.code, PROVIDER_SETTLEMENT_RETRY_REQUIRED)
      return true
    }
  )
  assert.deepEqual(retry.events, ["settle", "mark"])
  assert.deepEqual(
    retry.markedOperation(),
    operation,
    "the failed entitlement must mark the same exact terminal operation"
  )

  const markerFailure = dependencies({
    settlementFails: true,
    markerFails: true,
  })
  await assert.rejects(
    () =>
      settleTerminalProviderCheckoutDurably(
        { operation },
        markerFailure.value
      ),
    (error: unknown) => {
      assert.ok(error instanceof ProviderTerminalSettlementError)
      assert.ok(error.markerError instanceof Error)
      return true
    }
  )
  assert.deepEqual(markerFailure.events, ["settle", "mark"])

  assert.deepEqual(providerSettlementRetryClearData(operation), {
    nextRetryAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
  })
  assert.deepEqual(
    providerSettlementRetryClearData({
      ...operation,
      type: "CREATE_PAYMENT",
      status: "TERMINAL_FAILED",
    }),
    {
      nextRetryAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
    },
    "a one-time failed checkout has no business dunning retry"
  )
  assert.deepEqual(
    providerSettlementRetryClearData({
      ...operation,
      type: "CHARGE_SAVED_METHOD",
      status: "TERMINAL_FAILED",
    }),
    {
      lastErrorCode: null,
      lastErrorMessage: null,
    },
    "clearing a local-settlement marker must preserve recurring dunning nextRetryAt"
  )
  assert.deepEqual(
    providerSettlementRetryClearData({
      ...operation,
      type: "CHARGE_SAVED_METHOD",
      status: "TERMINAL_FAILED",
      requestMetadata: {
        ...operation.requestMetadata,
        purpose: "STORE_ORDER",
      },
    }),
    {
      nextRetryAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
    },
    "a failed saved-method store checkout releases stock but has no dunning retry"
  )

  const root = process.cwd()
  const refresh = readFileSync(
    join(root, "src/lib/payments/provider-checkout-refresh-service.ts"),
    "utf8"
  )
  const create = readFileSync(
    join(root, "src/lib/payments/provider-checkout-service.ts"),
    "utf8"
  )
  const fulfillment = readFileSync(
    join(root, "src/lib/payments/provider-checkout-fulfillment.ts"),
    "utf8"
  )
  const reconciliation = readFileSync(
    join(root, "src/lib/payments/provider-reconciliation-worker.ts"),
    "utf8"
  )
  const settlementRetry = readFileSync(
    join(root, "src/lib/payments/provider-settlement-retry.ts"),
    "utf8"
  )
  const statusRoute = readFileSync(
    join(root, "src/app/api/payments/checkouts/[checkoutId]/status/route.ts"),
    "utf8"
  )

  assert.match(
    refresh,
    /providerOperationNeedsDurableTerminalSettlement[\s\S]*errorCode: needsDurableCheckoutSettlement[\s\S]*PROVIDER_SETTLEMENT_RETRY_REQUIRED[\s\S]*nextRetryAt: needsDurableCheckoutSettlement[\s\S]*providerSettlementRetryAt/,
    "terminal one-time and saved-method outcomes must atomically persist their settlement marker"
  )
  assert.match(
    create,
    /const needsDurableCheckoutSettlement[\s\S]*errorCode: needsDurableCheckoutSettlement[\s\S]*PROVIDER_SETTLEMENT_RETRY_REQUIRED[\s\S]*await this\.settleTerminalState\(terminalState\)/,
    "an already-terminal provider response at checkout creation must use the same durable handoff"
  )
  assert.match(
    refresh,
    /if \(alreadyTerminal\(state\.status\)\)[\s\S]*settleTerminalState\(state\)/,
    "already-terminal status polls must replay local settlement"
  )
  assert.match(
    refresh,
    /return this\.settleTerminalState\(refreshed\)/,
    "new terminal provider reads must settle before returning"
  )
  assert.ok(
    statusRoute.indexOf(".refresh(checkoutId)") <
      statusRoute.lastIndexOf("createProviderCheckoutEnvelopeFromState"),
    "the public status envelope must be created only after the durable handoff"
  )
  for (const purpose of [
    "BOOKING",
    "CREDIT_PURCHASE",
    "GIFT_CREDIT_PURCHASE",
    "VAULT_COURSE",
    "VAULT_PLAN_ACCESS",
    "STORE_ORDER",
  ]) {
    assert.match(
      fulfillment,
      new RegExp(`metadata\\.purpose === "${purpose}"`),
      `${purpose} must have an explicit terminal-settlement identity`
    )
  }
  assert.match(
    fulfillment,
    /CHECKOUT_SETTLEMENT_PURPOSE_REQUIRES_DEDICATED_FINALIZER/,
    "membership payment-method updates must not be mistaken for a settled entitlement"
  )
  assert.match(
    reconciliation,
    /lastErrorCode: PROVIDER_SETTLEMENT_RETRY_REQUIRED/,
    "reconciliation must select exact terminal settlement markers"
  )
  assert.match(
    settlementRetry,
    /paymentOperationAttempt\.updateMany[\s\S]*failureMessage: providerFailureMessage/,
    "clearing the local-settlement marker must also clear the completed attempt's temporary error"
  )
  assert.match(
    settlementRetry,
    /tx\.payment\.update[\s\S]*failureMessage: providerFailureMessage/,
    "a successfully settled payment must not retain a temporary pending-settlement warning"
  )
  const localSettlement = reconciliation.slice(
    reconciliation.indexOf("async function settleWithDurableRetry"),
    reconciliation.indexOf("async function leaveForManualReview")
  )
  assert.match(localSettlement, /settleTerminalProviderCheckoutDurably/)
  assert.doesNotMatch(
    localSettlement,
    /createPayment|createCheckoutSession|chargeSavedPaymentMethod/,
    "terminal marker recovery must remain local-only and never recharge"
  )

  console.log("provider checkout terminal handoff logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
