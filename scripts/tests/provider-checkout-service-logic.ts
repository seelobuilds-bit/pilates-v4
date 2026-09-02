import assert from "node:assert/strict"
import { ProviderCheckoutService } from "../../src/lib/payments/provider-checkout-service"
import { DefinitiveProviderPaymentFailure } from "../../src/lib/payments/provider-errors"

const now = new Date("2026-08-04T12:00:00.000Z")

function harness(options: {
  sessionStatus?: "REQUIRES_ACTION" | "SUCCEEDED" | "FAILED" | "CANCELED"
  settlementFails?: boolean
  embeddedProvider?: "MOLLIE"
  nativeStripe?: boolean
  embeddedDeclinesOnce?: boolean
  customerActionBusy?: boolean
  hostedHandoffFails?: boolean
} = {}) {
  const records: Array<Record<string, unknown>> = []
  const settlements: Array<Record<string, unknown>> = []
  const embeddedConfirmations: Array<Record<string, unknown>> = []
  const hostedHandoffs: Array<Record<string, unknown>> = []
  let customerActionClaims = 0
  let providerCalls = 0
  let state: Record<string, unknown> | null = null
  const provider = options.embeddedProvider || "STRIPE"
  const accountScopeId = provider === "MOLLIE" ? "pfl_studio_1" : "acct_1"
  const reserved = {
    payment: {
      id: "payment_1",
      status: "PENDING",
      providerAccountId: "provider_account_1",
      paymentRouteId: "route_1",
      locationId: "location_1",
      bookingSettlementPlanHash: null,
    },
    operation: {
      id: "operation_1",
      operationKey: "checkout:studio_1:cart_1",
      requestFingerprint: "a".repeat(64),
      status: "RESERVED",
      idempotencyKey: "checkout:studio_1:cart_1",
      credentialVersionId: "credential_1",
    },
    replay: false,
  } as const
  const route = {
    routeId: "route_1",
    routeVersion: 1,
    studioId: "studio_1",
    locationId: "location_1",
    locationScopeKey: "location:location_1",
    currency: "eur",
    purpose: "ON_SESSION",
    environment: "SANDBOX",
    providerAccountId: "provider_account_1",
    provider,
    externalMerchantAccountId: accountScopeId,
  } as const
  const dependencies = {
    findReplay: async () => null,
    resolveRoute: async () => route,
    resolveExecution: async () => ({
      credentialVersionId: "credential_1",
      context: {
        account: {
          providerAccountId: "provider_account_1",
          provider,
          accountScopeId,
          externalMerchantAccountId: accountScopeId,
          ownership: "STUDIO_OWNED",
          connectionType: "API_CREDENTIALS",
          credentialRef: "ref",
          credentialVersion: 1,
          environment: "SANDBOX",
          studioId: "studio_1",
          locationId: "location_1",
        },
        credentials: { secretKey: "secret" },
      },
      adapter: {
        provider,
        capabilities: new Set(
          provider === "MOLLIE"
            ? ["PAYMENTS", "EMBEDDED_CHECKOUT", "HOSTED_CHECKOUT"]
            : options.nativeStripe
              ? ["PAYMENTS", "EMBEDDED_CHECKOUT", "HOSTED_CHECKOUT"]
              : ["HOSTED_CHECKOUT"]
        ),
        inspectAccount: async () => {
          throw new Error("unused")
        },
        createCheckoutSession: async () => {
          providerCalls += 1
          if (options.nativeStripe) {
            return {
              provider: "STRIPE",
              accountScopeId: "acct_1",
              providerPaymentId: "pi_native_1",
              providerSessionId: "pi_native_1",
              status: "REQUIRES_ACTION",
              presentation: {
                kind: "NATIVE_SDK",
                sdk: "STRIPE",
                clientSecret: "pi_native_1_secret_test",
                publicKey: "pk_test_native",
                sessionId: "pi_native_1",
                providerConfig: {
                  customerSessionClientSecret: "cuss_native_secret_test",
                },
              },
              expiresAt: null,
            }
          }
          if (provider === "MOLLIE") {
            return {
              provider,
              accountScopeId,
              providerPaymentId: "mollie-pending:payment_1",
              providerSessionId: "payment_1",
              status: "REQUIRES_ACTION",
              presentation: {
                kind: "EMBEDDED_WEB",
                sdk: "MOLLIE",
                clientSecret: "payment_1",
                publicKey: "pfl_studio_1",
                sessionId: "payment_1",
                providerConfig: { environment: "SANDBOX" },
              },
              expiresAt: null,
            }
          }
          return {
            provider: "STRIPE",
            accountScopeId: "acct_1",
            providerPaymentId: "pi_1",
            providerSessionId: "cs_1",
            status: options.sessionStatus || "REQUIRES_ACTION",
            presentation: {
              kind: "HOSTED_REDIRECT",
              url: "https://checkout.stripe.com/c/pay/cs_1",
            },
            expiresAt: new Date("2026-08-04T12:30:00.000Z"),
          }
        },
        completeEmbeddedCheckout: async (
          _context: unknown,
          providerPaymentId: string,
          providerConfirmationToken: string,
          request: Record<string, unknown>
        ) => {
          embeddedConfirmations.push({
            providerPaymentId,
            providerConfirmationToken,
            request,
          })
          if (
            options.embeddedDeclinesOnce &&
            embeddedConfirmations.length === 1
          ) {
            throw new DefinitiveProviderPaymentFailure(
              "MOLLIE",
              "CARD_DECLINED",
              "The test card was declined."
            )
          }
          return {
            provider: "MOLLIE",
            accountScopeId,
            providerPaymentId: "tr_mollie_1",
            providerChargeId: "tr_mollie_1",
            status: "SUCCEEDED",
            amountMinor: 2500,
            currency: "eur",
            rawReference: { localPaymentId: "payment_1" },
          }
        },
        replaceUntouchedEmbeddedCheckoutWithHosted: async (
          _context: unknown,
          providerPaymentId: string,
          request: Record<string, unknown>
        ) => {
          hostedHandoffs.push({ providerPaymentId, request })
          if (options.hostedHandoffFails) throw new Error("timeout")
          return {
            provider: "MOLLIE",
            accountScopeId,
            providerPaymentId: "tr_mollie_hosted_1",
            providerSessionId: "tr_mollie_hosted_1",
            status: "REQUIRES_ACTION",
            presentation: {
              kind: "HOSTED_REDIRECT",
              url: "https://www.mollie.com/checkout/select-method/test",
            },
            expiresAt: null,
          }
        },
      },
    }),
    reserve: async () => reserved,
    claim: async () => ({}),
    claimCustomerAction: async () => {
      customerActionClaims += 1
      return options.customerActionBusy ? null : {}
    },
    record: async (input: Record<string, unknown>) => {
      records.push(input)
      const previous = state
      state = {
        operationId: "operation_1",
        operationType: "CREATE_PAYMENT",
        paymentId: "payment_1",
        studioId: "studio_1",
        locationId: "location_1",
        credentialVersionId: "credential_1",
        amountMinor: 2500,
        currency: "eur",
        provider,
        providerAccountId: "provider_account_1",
        accountScopeId,
        providerCustomerId: null,
        providerResourceId: input.providerResourceId === undefined
          ? previous?.providerResourceId || null
          : input.providerResourceId || null,
        providerSessionId: input.providerSessionId === undefined
          ? previous?.providerSessionId || null
          : input.providerSessionId || null,
        providerTransactionId: input.providerTransactionId === undefined
          ? previous?.providerTransactionId || null
          : input.providerTransactionId || null,
        requestMetadata: {
          version: 1,
          purpose: "CREDIT_PURCHASE",
          clientReturnUrl: "https://booking.current.test/complete",
          clientCancelUrl: "https://booking.current.test/cancel",
          locationId: "location_1",
        },
        status: input.status,
        responseMetadata: input.responseMetadata === undefined
          ? previous?.responseMetadata || null
          : input.responseMetadata || null,
      }
    },
    load: async () => state,
    settleTerminal: async (operation: Record<string, unknown>) => {
      settlements.push(operation)
      if (options.settlementFails) {
        throw new Error("local entitlement settlement failed")
      }
    },
    checkoutBaseUrl: "https://app.current.test",
    checkoutAccessSecret: "x".repeat(32),
    allowedHostedOrigins: () => provider === "MOLLIE"
      ? ["https://www.mollie.com"]
      : ["https://checkout.stripe.com"],
    now: () => now,
  }
  return {
    dependencies,
    records,
    settlements,
    embeddedConfirmations,
    hostedHandoffs,
    reserved,
    route,
    get state() { return state },
    get providerCalls() { return providerCalls },
    get customerActionClaims() { return customerActionClaims },
  }
}

const input = {
  studioId: "studio_1",
  clientId: "client_1",
  locationId: "location_1",
  amountMinor: 2500,
  currency: "EUR",
  description: "Class pack",
  purpose: "CREDIT_PURCHASE",
  origin: "BOOKING",
  collectionMethod: "ONLINE",
  operationKey: "checkout:studio_1:cart_1",
  metadata: { offerId: "offer_1" },
  requestFingerprintPayload: { offerId: "offer_1", amountMinor: 2500 },
  clientReturnUrl: "https://booking.current.test/complete",
  clientCancelUrl: "https://booking.current.test/cancel",
  environment: "SANDBOX",
} as const

async function main() {
  const first = harness()
  const result = await new ProviderCheckoutService(first.dependencies as never).start(input)
  assert.equal(result.paymentId, "payment_1")
  assert.equal(result.checkout.status, "REQUIRES_ACTION")
  assert.equal(result.checkout.presentation?.kind, "HOSTED_REDIRECT")
  assert.equal(first.providerCalls, 1)
  assert.equal(first.records[0]?.status, "REQUIRES_ACTION")
  assert.match(result.checkout.statusUrl, /token=/)
  assert.match(result.checkout.completeUrl, /token=/)

  const native = harness({ nativeStripe: true })
  const nativeResult = await new ProviderCheckoutService(
    native.dependencies as never
  ).start({
    ...input,
    presentationPreference: "NATIVE_SDK",
    merchantDisplayName: "Reformed Pilates",
    nativeReturnUrl: "reformedpilates://stripe-redirect",
    providerCustomerId: "cus_native_1",
  })
  assert.equal(nativeResult.checkout.presentation?.kind, "NATIVE_STRIPE")
  if (nativeResult.checkout.presentation?.kind !== "NATIVE_STRIPE") {
    throw new Error("Expected a native Stripe checkout")
  }
  assert.equal(nativeResult.checkout.presentation.customerId, "cus_native_1")
  assert.equal(
    nativeResult.checkout.presentation.customerSessionClientSecret,
    "cuss_native_secret_test"
  )
  assert.equal(
    nativeResult.checkout.presentation.returnUrl,
    "reformedpilates://stripe-redirect"
  )
  assert.equal(
    nativeResult.checkout.presentation.merchantDisplayName,
    "Reformed Pilates"
  )
  assert.equal(nativeResult.checkout.presentation.fallback, null)

  const embedded = harness({ embeddedProvider: "MOLLIE" })
  const embeddedService = new ProviderCheckoutService(embedded.dependencies as never)
  const embeddedStart = await embeddedService.start({
    ...input,
    presentationPreference: "EMBEDDED_WEB",
  })
  assert.equal(embeddedStart.checkout.presentation?.kind, "EMBEDDED_WEB")
  assert.equal(embeddedStart.checkout.provider, "MOLLIE")
  const embeddedCompleted = await embeddedService.confirmEmbedded({
    operationId: "operation_1",
    providerConfirmationToken: "mollie_card_token_1",
  })
  assert.equal(embeddedCompleted.checkout.status, "SUCCEEDED")
  assert.equal(embedded.records.at(-1)?.providerResourceId, "tr_mollie_1")
  assert.equal(embedded.records.at(-1)?.providerChargeId, "tr_mollie_1")
  assert.equal(embedded.embeddedConfirmations.length, 1)
  assert.equal(embedded.customerActionClaims, 1)
  assert.equal(
    embedded.embeddedConfirmations[0]?.providerConfirmationToken,
    "mollie_card_token_1"
  )
  assert.equal(
    (embedded.embeddedConfirmations[0]?.request as Record<string, unknown>)
      .localPaymentId,
    "payment_1"
  )

  const embeddedReplay = await embeddedService.confirmEmbedded({
    operationId: "operation_1",
    providerConfirmationToken: "must_not_be_used_again",
  })
  assert.equal(embeddedReplay.checkout.status, "SUCCEEDED")
  assert.equal(
    embedded.embeddedConfirmations.length,
    1,
    "reloading a completed embedded checkout must never submit its token twice"
  )

  const declinedEmbedded = harness({
    embeddedProvider: "MOLLIE",
    embeddedDeclinesOnce: true,
  })
  const declinedEmbeddedService = new ProviderCheckoutService(
    declinedEmbedded.dependencies as never
  )
  await declinedEmbeddedService.start({
    ...input,
    presentationPreference: "EMBEDDED_WEB",
  })
  await assert.rejects(
    () => declinedEmbeddedService.confirmEmbedded({
      operationId: "operation_1",
      providerConfirmationToken: "declined_card_token",
    }),
    (error: unknown) => {
      assert.equal(
        (error as { code?: string }).code,
        "CHECKOUT_PAYMENT_DECLINED"
      )
      return true
    }
  )
  assert.equal(
    (declinedEmbedded.state as Record<string, unknown>).status,
    "REQUIRES_ACTION",
    "a definitive card decline must remain safe for a deliberate new card token"
  )
  const retriedEmbedded = await declinedEmbeddedService.confirmEmbedded({
    operationId: "operation_1",
    providerConfirmationToken: "replacement_card_token",
  })
  assert.equal(retriedEmbedded.checkout.status, "SUCCEEDED")
  assert.deepEqual(
    declinedEmbedded.embeddedConfirmations.map(
      (entry) => entry.providerConfirmationToken
    ),
    ["declined_card_token", "replacement_card_token"]
  )
  assert.equal(
    declinedEmbedded.records.at(-2)?.errorCode,
    "CARD_DECLINED",
    "a definitive decline must be recorded against the claimed attempt"
  )

  const hostedHandoff = harness({ embeddedProvider: "MOLLIE" })
  const hostedHandoffService = new ProviderCheckoutService(
    hostedHandoff.dependencies as never
  )
  await hostedHandoffService.start({
    ...input,
    presentationPreference: "EMBEDDED_WEB",
  })
  const hostedResult = await hostedHandoffService.switchEmbeddedToHosted({
    operationId: "operation_1",
  })
  assert.equal(hostedResult.checkout.status, "REQUIRES_ACTION")
  assert.equal(hostedResult.checkout.presentation?.kind, "HOSTED_REDIRECT")
  assert.equal(hostedHandoff.hostedHandoffs.length, 1)
  assert.equal(
    hostedHandoff.hostedHandoffs[0]?.providerPaymentId,
    "mollie-pending:payment_1"
  )
  assert.equal(
    (hostedHandoff.hostedHandoffs[0]?.request as Record<string, unknown>)
      .idempotencyKey,
    "checkout:studio_1:cart_1"
  )
  const replayedHostedResult = await hostedHandoffService.switchEmbeddedToHosted({
    operationId: "operation_1",
  })
  assert.equal(replayedHostedResult.checkout.presentation?.kind, "HOSTED_REDIRECT")
  assert.equal(
    hostedHandoff.hostedHandoffs.length,
    1,
    "retrying the hosted-method button must reuse the one Mollie payment"
  )

  const busyCustomerAction = harness({
    embeddedProvider: "MOLLIE",
    customerActionBusy: true,
  })
  const busyCustomerActionService = new ProviderCheckoutService(
    busyCustomerAction.dependencies as never
  )
  await busyCustomerActionService.start({
    ...input,
    presentationPreference: "EMBEDDED_WEB",
  })
  await assert.rejects(
    () => busyCustomerActionService.confirmEmbedded({
      operationId: "operation_1",
      providerConfirmationToken: "must_not_reach_mollie",
    }),
    (error: unknown) => (error as { code?: string }).code === "CHECKOUT_BUSY"
  )
  assert.equal(busyCustomerAction.embeddedConfirmations.length, 0)

  const unknownHostedHandoff = harness({
    embeddedProvider: "MOLLIE",
    hostedHandoffFails: true,
  })
  const unknownHostedHandoffService = new ProviderCheckoutService(
    unknownHostedHandoff.dependencies as never
  )
  await unknownHostedHandoffService.start({
    ...input,
    presentationPreference: "EMBEDDED_WEB",
  })
  await assert.rejects(
    () => unknownHostedHandoffService.switchEmbeddedToHosted({
      operationId: "operation_1",
    }),
    (error: unknown) =>
      (error as { code?: string }).code ===
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN"
  )
  assert.equal(
    (unknownHostedHandoff.state as Record<string, unknown>).status,
    "OUTCOME_UNKNOWN"
  )
  assert.equal(
    unknownHostedHandoff.records.at(-1)?.errorCode,
    "HOSTED_HANDOFF_OUTCOME_UNKNOWN"
  )

  const terminalAtCreate = harness({ sessionStatus: "SUCCEEDED" })
  const terminalAtCreateResult = await new ProviderCheckoutService(
    terminalAtCreate.dependencies as never
  ).start(input)
  assert.equal(terminalAtCreateResult.checkout.status, "SUCCEEDED")
  assert.equal(
    terminalAtCreate.records[0]?.errorCode,
    "PROVIDER_SETTLEMENT_RETRY_REQUIRED",
    "an already-terminal provider create response must persist its local-settlement marker atomically"
  )
  assert.ok(terminalAtCreate.records[0]?.nextRetryAt instanceof Date)
  assert.deepEqual(terminalAtCreate.settlements, [
    {
      id: "operation_1",
      type: "CREATE_PAYMENT",
      status: "SUCCEEDED",
      requestMetadata: (terminalAtCreate.state as Record<string, unknown>)
        .requestMetadata,
    },
  ])

  const terminalAtCreateUnsettled = harness({
    sessionStatus: "SUCCEEDED",
    settlementFails: true,
  })
  await assert.rejects(
    () =>
      new ProviderCheckoutService(
        terminalAtCreateUnsettled.dependencies as never
      ).start(input),
    (error: unknown) => {
      assert.equal(
        (error as { code?: string }).code,
        "CHECKOUT_SETTLEMENT_RETRY_REQUIRED"
      )
      return true
    },
    "terminal checkout creation must not report clean success before local fulfillment"
  )
  assert.equal(
    terminalAtCreateUnsettled.records[0]?.errorCode,
    "PROVIDER_SETTLEMENT_RETRY_REQUIRED"
  )

  let restartRouteCalls = 0
  let restartExecutionCalls = 0
  let restartReserveCalls = 0
  let restartClaimCalls = 0
  const restartDependencies = {
    ...first.dependencies,
    findReplay: async () => ({
      ...first.reserved,
      operation: {
        ...first.reserved.operation,
        status: "REQUIRES_ACTION" as const,
      },
      replay: true as const,
    }),
    resolveRoute: async () => {
      restartRouteCalls += 1
      throw new Error("an exact replay must not resolve the replacement route")
    },
    resolveExecution: async () => {
      restartExecutionCalls += 1
      throw new Error("a completed provider write must not resolve credentials again")
    },
    reserve: async () => {
      restartReserveCalls += 1
      throw new Error("an exact replay must not reserve a second payment")
    },
    claim: async () => {
      restartClaimCalls += 1
      throw new Error("a checkout awaiting the customer must not be reclaimed")
    },
    load: async () => first.state,
  }
  const restarted = await new ProviderCheckoutService(
    restartDependencies as never
  ).start(input)
  assert.equal(restarted.paymentId, "payment_1")
  assert.equal(restarted.checkout.provider, "STRIPE")
  assert.equal(restarted.checkout.status, "REQUIRES_ACTION")
  assert.equal(restartRouteCalls, 0)
  assert.equal(restartExecutionCalls, 0)
  assert.equal(restartReserveCalls, 0)
  assert.equal(restartClaimCalls, 0)
  assert.equal(first.providerCalls, 1, "an app restart must not duplicate the provider write")

  const pendingReplay = harness()
  const pendingState = {
    ...(first.state as Record<string, unknown>),
    status: "RESERVED",
    responseMetadata: null,
    providerResourceId: null,
    providerSessionId: null,
    providerTransactionId: null,
  }
  let pendingReplayRouteCalls = 0
  let pinnedResolution: Record<string, unknown> | null = null
  const pendingExecution = pendingReplay.dependencies.resolveExecution
  await new ProviderCheckoutService({
    ...pendingReplay.dependencies,
    findReplay: async () => ({
      ...pendingReplay.reserved,
      replay: true as const,
    }),
    load: async () => pendingState,
    resolveRoute: async () => {
      pendingReplayRouteCalls += 1
      throw new Error("a reserved replay must not use replacement route B")
    },
    resolveExecution: async (resolutionInput: Record<string, unknown>) => {
      pinnedResolution = resolutionInput
      return pendingExecution()
    },
    reserve: async () => {
      throw new Error("the existing reservation must be reused")
    },
  } as never).start(input)
  assert.equal(pendingReplayRouteCalls, 0)
  assert.deepEqual(pinnedResolution, {
    providerAccountId: "provider_account_1",
    credentialVersionId: "credential_1",
    expectedStudioId: "studio_1",
    locationId: "location_1",
    purpose: "PINNED_OPERATION",
    requiredCapability: "HOSTED_CHECKOUT",
  })
  assert.equal(
    pendingReplay.providerCalls,
    1,
    "a reserved operation may make its first write only after claiming its pinned operation"
  )

  let changedFingerprintRouteCalls = 0
  await assert.rejects(
    () =>
      new ProviderCheckoutService({
        ...first.dependencies,
        findReplay: async () => {
          throw new Error("Operation key was already reserved with a different request")
        },
        resolveRoute: async () => {
          changedFingerprintRouteCalls += 1
          return first.route
        },
      } as never).start({
        ...input,
        requestFingerprintPayload: { offerId: "offer_changed", amountMinor: 2500 },
      }),
    /different request/
  )
  assert.equal(changedFingerprintRouteCalls, 0)

  const routeB = {
    ...first.route,
    routeId: "route_2",
    routeVersion: 2,
    providerAccountId: "provider_account_2",
    externalMerchantAccountId: "acct_2",
  } as const
  const reservedB = {
    ...first.reserved,
    payment: {
      ...first.reserved.payment,
      id: "payment_2",
      providerAccountId: "provider_account_2",
      paymentRouteId: "route_2",
    },
    operation: {
      ...first.reserved.operation,
      id: "operation_2",
      operationKey: "checkout:studio_1:cart_2",
      idempotencyKey: "checkout:studio_1:cart_2",
      credentialVersionId: "credential_2",
    },
  } as const
  const routeBHarness = harness()
  let routeBCalls = 0
  let reservedAccount = ""
  const baseExecution = routeBHarness.dependencies.resolveExecution
  const routedToB = await new ProviderCheckoutService({
    ...routeBHarness.dependencies,
    resolveRoute: async () => {
      routeBCalls += 1
      return routeB
    },
    resolveExecution: async () => {
      const value = await baseExecution()
      return {
        ...value,
        credentialVersionId: "credential_2",
        context: {
          ...value.context,
          account: {
            ...value.context.account,
            providerAccountId: "provider_account_2",
            accountScopeId: "acct_2",
            externalMerchantAccountId: "acct_2",
          },
        },
      }
    },
    reserve: async (reservationInput: { route: { providerAccountId: string } }) => {
      reservedAccount = reservationInput.route.providerAccountId
      return reservedB
    },
  } as never).start({
    ...input,
    operationKey: "checkout:studio_1:cart_2",
    requestFingerprintPayload: { offerId: "offer_1", amountMinor: 2500, attempt: 2 },
  })
  assert.equal(routedToB.paymentId, "payment_2")
  assert.equal(routeBCalls, 1)
  assert.equal(reservedAccount, "provider_account_2")
  assert.equal(routeBHarness.providerCalls, 1)

  const badOrigin = harness()
  badOrigin.dependencies.allowedHostedOrigins = () => ["https://payments.example.com"]
  await assert.rejects(
    () => new ProviderCheckoutService(badOrigin.dependencies as never).start(input),
    (error: unknown) =>
      Boolean(
        error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN"
      )
  )
  assert.equal(badOrigin.providerCalls, 1)
  assert.equal(badOrigin.records[0]?.status, "OUTCOME_UNKNOWN")

  const ambiguous = harness()
  const execution = ambiguous.dependencies.resolveExecution
  ambiguous.dependencies.resolveExecution = async () => {
    const value = await execution()
    return {
      ...value,
      adapter: {
        ...value.adapter,
        createCheckoutSession: async () => {
          throw new Error("timeout")
        },
      },
    }
  }
  await assert.rejects(
    () => new ProviderCheckoutService(ambiguous.dependencies as never).start(input),
    (error: unknown) =>
      Boolean(
        error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN"
      )
  )
  assert.equal(ambiguous.records[0]?.status, "OUTCOME_UNKNOWN")

  console.log("provider checkout service logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
