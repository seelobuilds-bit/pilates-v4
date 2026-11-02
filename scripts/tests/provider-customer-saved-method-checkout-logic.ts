import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  ProviderCheckoutService,
  type ProviderCheckoutStoredState,
} from "../../src/lib/payments/provider-checkout-service"
import {
  createProviderCustomerSavedMethodConsentEvidence,
  parsePersistedCustomerSavedMethodConsent,
  PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
} from "../../src/lib/payments/provider-customer-saved-method-consent"
import { DefinitiveProviderPaymentFailure } from "../../src/lib/payments/provider-errors"
import {
  providerAccountSupportsCustomerSavedMethodCheckout,
  providerSupportsCustomerSavedMethodCheckout,
} from "../../src/lib/payments/provider-customer-saved-method-capability"

const now = new Date("2026-08-11T12:00:00.000Z")

function harness(options: {
  result?:
    | "SUCCEEDED"
    | "REQUIRES_ACTION"
    | "MISMATCH"
    | "INTERRUPTED"
    | "DEFINITIVE_REJECTION"
  provider?: "REVOLUT" | "SUMUP"
  busy?: boolean
  supportsCustomerSavedMethods?: boolean
} = {}) {
  const provider = options.provider || "REVOLUT"
  const records: Array<Record<string, unknown>> = []
  const providerRequests: Array<Record<string, unknown>> = []
  const resolvedMethods: Array<Record<string, unknown>> = []
  let state: ProviderCheckoutStoredState | null = null
  let requestMetadata: unknown = null
  const supports = options.supportsCustomerSavedMethods !== false
  const adapter = {
    provider: provider,
    capabilities: new Set([
      "PAYMENTS",
      "HOSTED_CHECKOUT",
      "EMBEDDED_CHECKOUT",
      "CUSTOMERS",
      "SAVED_PAYMENT_METHODS",
    ] as const),
    ...(supports
      ? {
          embeddedCheckoutCanSaveCustomerPaymentMethod: true as const,
          listPaymentMethods: async () => [],
          completeCustomerInitiatedSavedPayment: async (
            _context: unknown,
            providerPaymentId: string,
            request: Record<string, unknown>
          ) => {
            providerRequests.push({ providerPaymentId, request })
            if (options.result === "INTERRUPTED") {
              throw new Error("simulated interrupted response")
            }
            if (options.result === "DEFINITIVE_REJECTION") {
              throw new DefinitiveProviderPaymentFailure(
                "REVOLUT",
                "SAVED_CARD_REJECTED",
                "This saved card cannot be used."
              )
            }
            if (options.result === "MISMATCH") {
              return {
                provider: provider,
                accountScopeId: "merchant-wrong",
                providerPaymentId,
                status: "SUCCEEDED" as const,
                amountMinor: 2500,
                currency: "eur",
              }
            }
            return {
              provider: provider,
              accountScopeId: "merchant-1",
              providerPaymentId,
              status:
                options.result === "REQUIRES_ACTION"
                  ? ("REQUIRES_ACTION" as const)
                  : ("SUCCEEDED" as const),
              amountMinor: 2500,
              currency: "eur",
              customerId: "customer-1",
              paymentMethodId: "customer-1:card:method-1",
              requiresActionUrl:
                options.result === "REQUIRES_ACTION"
                  ? "https://issuer-bank.test/3ds/challenge"
                  : null,
            }
          },
          completeEmbeddedCheckout: async (
            _context: unknown,
            providerPaymentId: string,
            confirmation: string,
            request: Record<string, unknown>
          ) => {
            providerRequests.push({ confirmation, request })
            return { provider, accountScopeId: "merchant-1", providerPaymentId,
              status: "SUCCEEDED" as const, amountMinor: 2500, currency: "eur",
              customerId: "customer-1", paymentMethodId: "customer-1:card:method-1" }
          },
          recoverCustomerInitiatedSavedPayment: async (
            _context: unknown,
            providerPaymentId: string,
            request: Record<string, unknown>
          ) => {
            providerRequests.push({ recover: providerPaymentId, request })
            return {
              provider: provider,
              accountScopeId: "merchant-1",
              providerPaymentId: "order-1",
              status: "SUCCEEDED" as const,
              amountMinor: 2500,
              currency: "eur",
              customerId: "customer-1",
              paymentMethodId: "customer-1:card:method-1",
            }
          },
        }
      : {}),
    inspectAccount: async () => {
      throw new Error("unused")
    },
    createCheckoutSession: async (
      _context: unknown,
      request: Record<string, unknown>
    ) => {
      providerRequests.push({ create: request })
      return {
        provider: provider,
        accountScopeId: "merchant-1",
        providerPaymentId: "order-1",
        providerSessionId: "order-1",
        status: "REQUIRES_ACTION" as const,
        presentation: {
          kind: "EMBEDDED_WEB" as const,
          sdk: provider,
          clientSecret: "order-token-1",
          publicKey: "pk_revolut_public",
          sessionId: "order-1",
          providerConfig: {
            environment: "SANDBOX",
            savePaymentMethodFor: "customer",
            ...(provider === "SUMUP" ? { customerCardSetupId: "setup-return-1" } : {}),
          },
          fallbackUrl: "https://checkout.revolut.com/order-1",
        },
        expiresAt: null,
      }
    },
  }
  const dependencies = {
    findReplay: async () => null,
    resolveRoute: async () => ({
      routeId: "route-1",
      routeVersion: 1,
      providerAccountId: "provider-account-1",
      provider: provider,
      externalMerchantAccountId: "merchant-1",
      environment: "SANDBOX" as const,
      studioId: "studio-1",
      locationId: "location-1",
      locationScopeKey: "location:location-1",
      currency: "eur",
      purpose: "ON_SESSION" as const,
    }),
    resolveExecution: async () => ({
      credentialVersionId: "credential-1",
      context: {
        account: {
          providerAccountId: "provider-account-1",
          provider: provider,
          accountScopeId: "merchant-1",
          externalMerchantAccountId: "merchant-1",
          ownership: "STUDIO_OWNED" as const,
          connectionType: "API_CREDENTIALS" as const,
          credentialRef: "ref",
          credentialVersion: 1,
          environment: "SANDBOX" as const,
          studioId: "studio-1",
          locationId: "location-1",
        },
        credentials: { apiKey: "sandbox" },
      },
      adapter,
    }),
    reserve: async (input: Record<string, unknown>) => {
      requestMetadata = input.requestMetadata
      return {
        payment: {
          id: "payment-1",
          status: "PENDING" as const,
          providerAccountId: "provider-account-1",
          paymentRouteId: "route-1",
          locationId: "location-1",
          bookingSettlementPlanHash: "plan-hash",
        },
        operation: {
          id: "operation-1",
          operationKey: "booking:studio-1:client-1:attempt-1",
          requestFingerprint: "a".repeat(64),
          status: "RESERVED" as const,
          idempotencyKey: "booking:studio-1:client-1:attempt-1",
          credentialVersionId: "credential-1",
        },
        replay: false,
      }
    },
    claim: async () => ({}),
    claimCustomerAction: async () => (options.busy ? null : {}),
    record: async (input: Record<string, unknown>) => {
      records.push(input)
      const previous = state
      state = {
        operationId: "operation-1",
        operationType: "CREATE_PAYMENT",
        paymentId: "payment-1",
        studioId: "studio-1",
        locationId: "location-1",
        credentialVersionId: "credential-1",
        amountMinor: 2500,
        currency: "eur",
        status: input.status as ProviderCheckoutStoredState["status"],
        provider,
        providerAccountId: "provider-account-1",
        accountScopeId: "merchant-1",
        providerCustomerId: "customer-1",
        providerResourceId:
          input.providerResourceId === undefined
            ? previous?.providerResourceId || null
            : input.providerResourceId,
        providerSessionId:
          input.providerSessionId === undefined
            ? previous?.providerSessionId || null
            : input.providerSessionId,
        providerTransactionId:
          input.providerTransactionId === undefined
            ? previous?.providerTransactionId || null
            : input.providerTransactionId,
        requestMetadata,
        responseMetadata:
          input.responseMetadata === undefined
            ? previous?.responseMetadata || null
            : input.responseMetadata,
      } as ProviderCheckoutStoredState
    },
    load: async () => state,
    settleTerminal: async () => ({}),
    resolveCustomerInitiatedPaymentMethod: async (
      input: Record<string, unknown>
    ) => {
      resolvedMethods.push(input)
      return {
        providerCustomerId: "customer-1",
        providerPaymentMethodId: "customer-1:card:method-1",
      }
    },
    checkoutBaseUrl: "https://booking.current.test",
    checkoutAccessSecret: "s".repeat(64),
    allowedHostedOrigins: () => ["https://checkout.revolut.com"],
    now: () => now,
  }
  return {
    service: new ProviderCheckoutService(dependencies),
    records,
    providerRequests,
    resolvedMethods,
  }
}

const startInput = {
  studioId: "studio-1",
  clientId: "client-1",
  locationId: "location-1",
  amountMinor: 2500,
  currency: "eur",
  description: "Single reformer class",
  purpose: "BOOKING" as const,
  origin: "BOOKING" as const,
  collectionMethod: "ONLINE" as const,
  operationKey: "booking:studio-1:client-1:attempt-1",
  metadata: { bookingSettlementPlanHash: "plan-hash" },
  requestFingerprintPayload: { version: 1, plan: "plan-hash" },
  clientReturnUrl: "https://booking.current.test/studio/account",
  clientCancelUrl: "https://booking.current.test/studio/account",
  environment: "SANDBOX" as const,
  presentationPreference: "EMBEDDED_WEB" as const,
  providerCustomerId: "customer-1",
  expectedProviderAccountId: "provider-account-1",
  savePaymentMethod: true,
  savePaymentMethodFor: "CUSTOMER" as const,
  customerSavedPaymentMethods: [{
    id: "local-method-1",
    type: "CARD",
    brand: "visa",
    last4: "1111",
    expiryMonth: 12,
    expiryYear: 2030,
    isDefault: true,
  }],
}

async function main() {
  const consent = createProviderCustomerSavedMethodConsentEvidence({
    request: {
      accepted: true,
      version: PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
    },
    checkoutBaseUrl: "https://booking.current.test",
    source: "web_booking",
    now,
    evidence: { bookingSettlementPlanHash: "plan-hash" },
  })
  assert.equal(consent.evidence.authority, "CUSTOMER_INITIATED_ONLY")
  assert.ok(parsePersistedCustomerSavedMethodConsent({
    ...consent,
    consentedAt: consent.consentedAt.toISOString(),
  }))
  assert.equal(parsePersistedCustomerSavedMethodConsent({
    ...consent,
    consentedAt: consent.consentedAt.toISOString(),
    termsTextHash: "tampered",
  }), null)
  for (const source of [
    "web_store",
    "web_vault",
    "membership_arrangement",
  ] as const) {
    const surfaceConsent = createProviderCustomerSavedMethodConsentEvidence({
      request: {
        accepted: true,
        version: PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
      },
      checkoutBaseUrl: "https://booking.current.test",
      source,
      now,
      evidence: { purchaseKind: source },
    })
    assert.equal(
      parsePersistedCustomerSavedMethodConsent({
        ...surfaceConsent,
        consentedAt: surfaceConsent.consentedAt.toISOString(),
      })?.source,
      source
    )
  }

  for (const provider of [
    "STRIPE",
    "REVOLUT",
    "MOLLIE",
    "SQUARE",
    "PAYPAL",
    "SUMUP",
  ] as const) {
    assert.equal(providerSupportsCustomerSavedMethodCheckout(provider), true)
    assert.equal(
      providerAccountSupportsCustomerSavedMethodCheckout({
        provider,
        capabilities: [
          { capability: "EMBEDDED_CHECKOUT", status: "AVAILABLE" },
          { capability: "CUSTOMERS", status: "AVAILABLE" },
          { capability: "SAVED_PAYMENT_METHODS", status: "AVAILABLE" },
        ],
      }),
      true
    )
  }
  assert.equal(
    providerAccountSupportsCustomerSavedMethodCheckout({
      provider: "PAYPAL",
      capabilities: [
        { capability: "EMBEDDED_CHECKOUT", status: "AVAILABLE" },
        { capability: "CUSTOMERS", status: "AVAILABLE" },
        { capability: "SAVED_PAYMENT_METHODS", status: "UNAVAILABLE" },
      ],
    }),
    false,
    "the toggle must stay hidden when the exact studio account has not verified card vaulting"
  )

  const success = harness()
  const started = await success.service.start(startInput)
  assert.equal(started.checkout.provider, "REVOLUT")
  assert.equal(started.checkout.savedPaymentMethods?.[0]?.id, "local-method-1")
  assert.equal(
    (success.providerRequests[0]?.create as Record<string, unknown>)
      .savePaymentMethodFor,
    "CUSTOMER"
  )
  const completed = await success.service.confirmCustomerInitiatedSavedPayment({
    operationId: "operation-1",
    localPaymentMethodId: "local-method-1",
  })
  assert.equal(completed.checkout.status, "SUCCEEDED")
  assert.equal(success.resolvedMethods.length, 1)
  const selectedRequest = success.providerRequests[1]?.request as Record<string, unknown>
  assert.equal(selectedRequest.customerId, "customer-1")
  assert.equal(selectedRequest.paymentMethodId, "customer-1:card:method-1")
  assert.equal(selectedRequest.savePaymentMethod, false)
  assert.equal(selectedRequest.storedCredentialUsage, null)

  assert.equal(await success.service.confirmReturnedCustomerCardSetup({ operationId: "operation-1" }), null)
  const sumupReturn = harness({ provider: "SUMUP" })
  await sumupReturn.service.start(startInput)
  const returned = await sumupReturn.service.confirmReturnedCustomerCardSetup({ operationId: "operation-1" })
  assert.equal(returned?.checkout.status, "SUCCEEDED")
  assert.equal(sumupReturn.providerRequests[1]?.confirmation, "setup-return-1", "Use only the server-persisted setup on bank return")
  assert.equal(await sumupReturn.service.confirmReturnedCustomerCardSetup({ operationId: "operation-1" }), null)
  assert.equal(sumupReturn.providerRequests.length, 2, "Repeated bank returns cannot charge twice")
  const sumupWithoutSave = harness({ provider: "SUMUP" })
  await sumupWithoutSave.service.start({ ...startInput, savePaymentMethod: false, savePaymentMethodFor: undefined })
  assert.equal(await sumupWithoutSave.service.confirmReturnedCustomerCardSetup({ operationId: "operation-1" }), null)
  assert.equal(sumupWithoutSave.providerRequests.length, 1, "A setup marker cannot substitute for customer save consent")
  const busyReturn = harness({ provider: "SUMUP", busy: true })
  await busyReturn.service.start(startInput)
  await assert.rejects(() => busyReturn.service.confirmReturnedCustomerCardSetup({ operationId: "operation-1" }), /already being processed/)
  assert.equal(busyReturn.providerRequests.length, 1)

  const challenge = harness({ result: "REQUIRES_ACTION" })
  await challenge.service.start(startInput)
  const challenged = await challenge.service.confirmCustomerInitiatedSavedPayment({
    operationId: "operation-1",
    localPaymentMethodId: "local-method-1",
  })
  assert.equal(challenged.checkout.status, "REQUIRES_ACTION")
  assert.equal(challenged.checkout.presentation?.kind, "HOSTED_REDIRECT")
  assert.equal(
    challenged.checkout.presentation?.kind === "HOSTED_REDIRECT"
      ? challenged.checkout.presentation.url
      : null,
    "https://issuer-bank.test/3ds/challenge"
  )

  const absent = harness()
  await absent.service.start(startInput)
  await assert.rejects(
    () => absent.service.confirmCustomerInitiatedSavedPayment({
      operationId: "operation-1",
      localPaymentMethodId: "local-method-other",
    }),
    /cannot use the selected saved payment method/
  )
  assert.equal(absent.resolvedMethods.length, 0)
  assert.equal(absent.providerRequests.length, 1)

  const busy = harness({ busy: true })
  await busy.service.start(startInput)
  await assert.rejects(
    () => busy.service.confirmCustomerInitiatedSavedPayment({
      operationId: "operation-1",
      localPaymentMethodId: "local-method-1",
    }),
    /already being processed/
  )
  assert.equal(busy.providerRequests.length, 1)

  const mismatch = harness({ result: "MISMATCH" })
  await mismatch.service.start(startInput)
  await assert.rejects(
    () => mismatch.service.confirmCustomerInitiatedSavedPayment({
      operationId: "operation-1",
      localPaymentMethodId: "local-method-1",
    }),
    /did not match this checkout/
  )
  assert.equal(mismatch.records.at(-1)?.status, "OUTCOME_UNKNOWN")

  const interrupted = harness({ result: "INTERRUPTED" })
  await interrupted.service.start(startInput)
  await assert.rejects(
    () => interrupted.service.confirmCustomerInitiatedSavedPayment({
      operationId: "operation-1",
      localPaymentMethodId: "local-method-1",
    }),
    /Do not retry until its status has been checked/
  )
  assert.equal(interrupted.records.at(-1)?.status, "OUTCOME_UNKNOWN")
  assert.equal(
    (interrupted.records.at(-1)?.responseMetadata as Record<string, unknown>)
      .customerInitiatedSavedPaymentMethodId,
    "local-method-1"
  )
  const recovered =
    await interrupted.service.recoverCustomerInitiatedSavedPayment({
      operationId: "operation-1",
    })
  assert.equal(recovered.checkout.status, "SUCCEEDED")
  assert.equal(interrupted.providerRequests.length, 3)
  assert.equal(interrupted.providerRequests[2]?.recover, "order-1")

  const rejected = harness({ result: "DEFINITIVE_REJECTION" })
  await rejected.service.start(startInput)
  await assert.rejects(
    () => rejected.service.confirmCustomerInitiatedSavedPayment({
      operationId: "operation-1",
      localPaymentMethodId: "local-method-1",
    }),
    /This saved card cannot be used\./
  )
  assert.equal(rejected.records.at(-1)?.status, "REQUIRES_ACTION")
  assert.equal(
    rejected.records.at(-1)?.errorCode,
    "SAVED_CARD_REJECTED"
  )

  const unsupported = harness({ supportsCustomerSavedMethods: false })
  await assert.rejects(
    () => unsupported.service.start(startInput),
    /cannot safely save a method/
  )
  assert.equal(unsupported.providerRequests.length, 0)

  for (const surface of [
    { purpose: "CREDIT_PURCHASE", origin: "CREDIT_PURCHASE" },
    { purpose: "STORE_ORDER", origin: "STORE" },
    { purpose: "VAULT_COURSE", origin: "IN_APP_PURCHASE" },
  ] as const) {
    const checkout = harness()
    await checkout.service.start({
      ...startInput,
      purpose: surface.purpose,
      origin: surface.origin,
      operationKey: `${surface.purpose.toLowerCase()}:studio-1:client-1:attempt-1`,
    })
    const request = checkout.providerRequests[0]?.create as Record<string, unknown>
    assert.equal(request.savePaymentMethod, true)
    assert.equal(request.savePaymentMethodFor, "CUSTOMER")
    assert.equal(request.customerId, "customer-1")
  }

  const bookingSource = readFileSync(
    "src/app/(booking)/[subdomain]/book/page.tsx",
    "utf8"
  )
  const embedSource = readFileSync(
    "src/app/(booking)/[subdomain]/embed/page.tsx",
    "utf8"
  )
  for (const source of [bookingSource, embedSource]) {
    assert.doesNotMatch(source, /customerSavedMethodConsentAccepted/)
    assert.match(
      source,
      /customerSavedMethodConsent:[\s\S]{0,350}accepted: true,[\s\S]{0,150}PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION/
    )
    assert.match(source, /checkoutIntent === "credits"/)
    assert.match(source, /Save card and continue to payment/)
  }
  const storeSource = readFileSync(
    "src/app/(booking)/[subdomain]/store/cart/page.tsx",
    "utf8"
  )
  const vaultSource = readFileSync(
    "src/app/(booking)/[subdomain]/vault/[slug]/page.tsx",
    "utf8"
  )
  for (const source of [storeSource, vaultSource]) {
    assert.doesNotMatch(source, /customerSavedMethodConsentAccepted/)
    assert.match(source, /CustomerSavedMethodConsent/)
  }
  const consentComponent = readFileSync(
    "src/components/payments/customer-saved-method-consent.tsx",
    "utf8"
  )
  assert.match(consentComponent, /Card saved for faster checkout/)
  assert.match(consentComponent, /By continuing, you confirm:/)
  assert.doesNotMatch(consentComponent, /Switch/)
  const preparationSource = readFileSync(
    "src/lib/payments/provider-customer-saved-method.ts",
    "utf8"
  )
  assert.match(preparationSource, /purpose: "SAVED_METHOD_SETUP"/)
  assert.match(
    preparationSource,
    /savedMethodRoute\.providerAccountId !== route\.providerAccountId/,
    "the saved card must be created on the exact account taking the payment"
  )
  assert.match(
    preparationSource,
    /requiredCapability: "SAVED_PAYMENT_METHODS"/,
    "a stale or unapproved account must fail closed before card vaulting"
  )

  console.log("Customer-present saved payment method checkout and surface logic passed")
}

void main()
