import assert from "node:assert/strict"
import { ProviderCheckoutRefreshService } from "../../src/lib/payments/provider-checkout-refresh-service"

function state(overrides: Record<string, unknown> = {}) {
  return {
    operationId: "operation_1",
    operationType: "CREATE_PAYMENT",
    paymentId: "payment_1",
    studioId: "studio_1",
    locationId: "location_1",
    credentialVersionId: "credential_1",
    amountMinor: 2500,
    currency: "eur",
    status: "REQUIRES_ACTION",
    provider: "STRIPE",
    providerAccountId: "provider_account_1",
    accountScopeId: "acct_1",
    providerResourceId: "cs_1",
    providerSessionId: "cs_1",
    providerTransactionId: "cs_1",
    requestMetadata: {
      version: 1,
      purpose: "CREDIT_PURCHASE",
      clientReturnUrl: "https://booking.current.test/complete",
      clientCancelUrl: null,
      locationId: "location_1",
    },
    responseMetadata: null,
    ...overrides,
  }
}

function harness(
  result: Record<string, unknown>,
  initial = state(),
  completionResult: Record<string, unknown> | null = null
) {
  let current = initial
  const writes: Array<Record<string, unknown>> = []
  const retrievalIds: string[] = []
  const completionCalls: Array<Record<string, unknown>> = []
  const settlements: Array<Record<string, unknown>> = []
  let settlementFailure: Error | null = null
  const dependencies = {
    load: async () => current,
    resolveExecution: async (input: Record<string, unknown>) => {
      assert.equal(input.providerAccountId, "provider_account_1")
      return {
        credentialVersionId: "credential_1",
        context: {
          account: { provider: current.provider },
          credentials: {},
        },
        adapter: {
          provider: current.provider,
          capabilities: new Set(["PAYMENTS"]),
          approvedCheckoutRecovery:
            current.provider === "PAYPAL" ? "IDEMPOTENT_COMPLETION" : undefined,
          inspectAccount: async () => {
            throw new Error("unused")
          },
          retrievePayment: async (_context: unknown, providerPaymentId: string) => {
            retrievalIds.push(providerPaymentId)
            return result
          },
          completeCheckoutPayment: async (
            _context: unknown,
            providerPaymentId: string,
            idempotencyKey: string
          ) => {
            completionCalls.push({ providerPaymentId, idempotencyKey })
            return completionResult || result
          },
        },
      }
    },
    record: async (write: Record<string, unknown>) => {
      writes.push(write)
      current = state({
        ...current,
        status: write.status,
        providerResourceId: write.providerResourceId || current.providerResourceId,
        providerTransactionId: write.providerTransactionId || current.providerTransactionId,
        responseMetadata: write.responseMetadata || current.responseMetadata,
      })
    },
    settleTerminal: async (operation: Record<string, unknown>) => {
      settlements.push(operation)
      if (settlementFailure) throw settlementFailure
    },
  }
  return {
    dependencies,
    writes,
    retrievalIds,
    completionCalls,
    settlements,
    failSettlement(error: Error) {
      settlementFailure = error
    },
  }
}

async function main() {
  const untouchedSumup = {
    provider: "SUMUP", accountScopeId: "acct_1",
    providerPaymentId: "checkout:sumup_1", providerChargeId: null,
    status: "PROCESSING", amountMinor: 2500, currency: "eur",
    rawReference: { checkoutAwaitingPayment: true },
  }
  const sumupState = state({
    provider: "SUMUP", providerResourceId: "checkout:sumup_1",
    providerTransactionId: "checkout:sumup_1", providerSessionId: "sumup_1",
  })
  const untouched = harness(untouchedSumup, sumupState)
  assert.equal((await new ProviderCheckoutRefreshService(untouched.dependencies as never)
    .refresh("operation_1")).status, "REQUIRES_ACTION")
  assert.equal(untouched.retrievalIds.length, 1, "the provider must prove the checkout is untouched")
  assert.equal(untouched.writes.length, 0, "an unpaid status poll preserves customer action")
  assert.equal(untouched.completionCalls.length, 0, "a status poll never attempts a charge")

  for (const [result, initial, options] of [
    [untouchedSumup, sumupState, { completeApprovedPayment: true }],
    [untouchedSumup, state({ ...sumupState, status: "IN_PROGRESS" }), {}],
    [{ ...untouchedSumup, providerChargeId: "transaction_1" }, sumupState, {}],
    [{ ...untouchedSumup, rawReference: {} }, sumupState, {}],
    [{ ...untouchedSumup, provider: "STRIPE", providerPaymentId: "pi_1" }, state(), {}],
  ] as const) {
    const processing = harness(result, initial)
    assert.equal((await new ProviderCheckoutRefreshService(processing.dependencies as never)
      .refresh("operation_1", options)).status, "IN_PROGRESS",
    "submitted, uncertain and non-SumUp payments keep their existing processing behaviour")
  }

  const success = harness({
    provider: "STRIPE",
    accountScopeId: "acct_1",
    providerPaymentId: "pi_1",
    providerChargeId: "ch_1",
    status: "SUCCEEDED",
    amountMinor: 2500,
    currency: "eur",
  })
  const refreshed = await new ProviderCheckoutRefreshService(success.dependencies as never).refresh("operation_1")
  assert.equal(refreshed.status, "SUCCEEDED")
  assert.equal(success.writes[0]?.providerTransactionId, "pi_1")
  assert.equal(
    success.writes[0]?.errorCode,
    "PROVIDER_SETTLEMENT_RETRY_REQUIRED",
    "the terminal outcome write must atomically leave a local-settlement recovery marker"
  )
  assert.ok(success.writes[0]?.nextRetryAt instanceof Date)
  assert.deepEqual(success.settlements, [
    {
      id: "operation_1",
      type: "CREATE_PAYMENT",
      status: "SUCCEEDED",
      requestMetadata: state().requestMetadata,
    },
  ])

  const square = harness(
    {
      provider: "SQUARE",
      accountScopeId: "L_STUDIO_1",
      providerPaymentId: "sq_payment_1",
      status: "SUCCEEDED",
      amountMinor: 2500,
      currency: "EUR",
      rawReference: { orderId: "order_1" },
    },
    state({
      provider: "SQUARE",
      accountScopeId: "L_STUDIO_1",
      providerResourceId: "sq-order:order_1",
      providerTransactionId: "sq-order:order_1",
      providerSessionId: "link_1",
    })
  )
  const squareRefreshed = await new ProviderCheckoutRefreshService(
    square.dependencies as never
  ).refresh("operation_1")
  assert.equal(square.retrievalIds[0], "sq-order:order_1")
  assert.equal(squareRefreshed.providerTransactionId, "sq_payment_1")

  const squareMismatch = harness(
    {
      provider: "SQUARE",
      accountScopeId: "L_STUDIO_1",
      providerPaymentId: "sq_payment_unrelated",
      status: "SUCCEEDED",
      amountMinor: 2500,
      currency: "EUR",
      rawReference: { orderId: "order_2" },
    },
    state({
      provider: "SQUARE",
      accountScopeId: "L_STUDIO_1",
      providerResourceId: "sq-order:order_1",
      providerTransactionId: "sq-order:order_1",
      providerSessionId: "link_1",
    })
  )
  await assert.rejects(
    () => new ProviderCheckoutRefreshService(squareMismatch.dependencies as never)
      .refresh("operation_1"),
    /did not match/,
    "only the payment canonically tied to the pinned Square order may replace its alias"
  )
  assert.equal(squareMismatch.writes[0]?.status, "OUTCOME_UNKNOWN")

  let molliePendingReads = 0
  const molliePending = harness(
    {},
    state({
      provider: "MOLLIE",
      accountScopeId: "pfl_studio_1",
      providerResourceId: "mollie-pending:payment_1",
      providerTransactionId: "mollie-pending:payment_1",
      providerSessionId: "payment_1",
    })
  )
  molliePending.dependencies.resolveExecution = async () => {
    molliePendingReads += 1
    throw new Error("a local Mollie placeholder must never be read from Mollie")
  }
  const molliePendingState = await new ProviderCheckoutRefreshService(
    molliePending.dependencies as never
  ).refresh("operation_1")
  assert.equal(molliePendingState.status, "REQUIRES_ACTION")
  assert.equal(molliePendingReads, 0)

  const mismatch = harness({
    provider: "STRIPE",
    accountScopeId: "acct_1",
    providerPaymentId: "pi_2",
    status: "SUCCEEDED",
    amountMinor: 2400,
    currency: "eur",
  })
  await assert.rejects(
    () => new ProviderCheckoutRefreshService(mismatch.dependencies as never).refresh("operation_1"),
    /did not match/
  )
  assert.equal(mismatch.writes[0]?.status, "OUTCOME_UNKNOWN")

  const paypalApproved = {
    provider: "PAYPAL",
    accountScopeId: "paypal_client_1",
    providerPaymentId: "paypal_order_1",
    providerChargeId: null,
    status: "REQUIRES_ACTION",
    amountMinor: 2500,
    currency: "EUR",
    rawReference: { completionReady: true, localPaymentId: "payment_1" },
  }
  const paypalCompleted = {
    ...paypalApproved,
    providerChargeId: "paypal_capture_1",
    status: "SUCCEEDED",
    rawReference: {
      completionReady: false,
      captureId: "paypal_capture_1",
      localPaymentId: "payment_1",
    },
  }
  const paypal = harness(
    paypalApproved,
    state({
      provider: "PAYPAL",
      accountScopeId: "paypal_client_1",
      providerResourceId: "paypal_order_1",
      providerSessionId: "paypal_order_1",
      providerTransactionId: "paypal_order_1",
    }),
    paypalCompleted
  )
  const paypalRefreshed = await new ProviderCheckoutRefreshService(
    paypal.dependencies as never
  ).refresh("operation_1", { completeApprovedPayment: true })
  assert.equal(paypalRefreshed.status, "SUCCEEDED")
  assert.deepEqual(paypal.completionCalls, [{
    providerPaymentId: "paypal_order_1",
    idempotencyKey: "operation_1",
  }])

  const mismatchedPaypal = harness(
    { ...paypalApproved, amountMinor: 2400 },
    state({
      provider: "PAYPAL",
      accountScopeId: "paypal_client_1",
      providerResourceId: "paypal_order_1",
      providerSessionId: "paypal_order_1",
      providerTransactionId: "paypal_order_1",
    }),
    paypalCompleted
  )
  await assert.rejects(
    () => new ProviderCheckoutRefreshService(mismatchedPaypal.dependencies as never)
      .refresh("operation_1", { completeApprovedPayment: true }),
    /did not match/
  )
  assert.equal(
    mismatchedPaypal.completionCalls.length,
    0,
    "a mismatched approved order must never be captured"
  )
  assert.equal(mismatchedPaypal.writes[0]?.status, "OUTCOME_UNKNOWN")

  const mismatchedPaypalCompletion = harness(
    paypalApproved,
    state({
      provider: "PAYPAL",
      accountScopeId: "paypal_client_1",
      providerResourceId: "paypal_order_1",
      providerSessionId: "paypal_order_1",
      providerTransactionId: "paypal_order_1",
    }),
    { ...paypalCompleted, currency: "USD" }
  )
  await assert.rejects(
    () => new ProviderCheckoutRefreshService(
      mismatchedPaypalCompletion.dependencies as never
    ).refresh("operation_1", { completeApprovedPayment: true }),
    /Completed provider status did not match/
  )
  assert.equal(mismatchedPaypalCompletion.completionCalls.length, 1)
  assert.equal(mismatchedPaypalCompletion.writes[0]?.status, "OUTCOME_UNKNOWN")

  let terminalReads = 0
  const terminal = harness({}, state({ status: "SUCCEEDED" }))
  terminal.dependencies.resolveExecution = async () => {
    terminalReads += 1
    throw new Error("must not run")
  }
  const replay = await new ProviderCheckoutRefreshService(terminal.dependencies as never).refresh("operation_1")
  assert.equal(replay.status, "SUCCEEDED")
  assert.equal(terminalReads, 0)
  assert.equal(terminal.settlements.length, 1)
  assert.equal(terminal.settlements[0]?.status, "SUCCEEDED")

  const unsettled = harness({}, state({ status: "SUCCEEDED" }))
  unsettled.failSettlement(new Error("entitlement unavailable"))
  await assert.rejects(
    () =>
      new ProviderCheckoutRefreshService(unsettled.dependencies as never).refresh(
        "operation_1"
      ),
    (error: unknown) => {
      assert.equal(
        (error as { code?: string }).code,
        "CHECKOUT_SETTLEMENT_RETRY_REQUIRED"
      )
      return true
    },
    "a terminal checkout may not be returned as clean success when local settlement fails"
  )
  assert.equal(terminalReads, 0)

  console.log("provider checkout refresh service logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
