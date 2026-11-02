import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { SumUpPaymentProviderAdapter } from "../../src/lib/payments/adapters/sumup"
import type { ProviderHttpClient } from "../../src/lib/payments/adapters/http"
import type { ProviderExecutionContext, ProviderPaymentRequest } from "../../src/lib/payments/provider-types"
import { fingerprintProviderSetupMetadata, matchesProviderSetupFingerprint } from "../../src/lib/payments/provider-types"

const context: ProviderExecutionContext = {
  account: {
    provider: "SUMUP", providerAccountId: "sumup_test_account", accountScopeId: "sumup_test_scope",
    externalMerchantAccountId: "M_TEST", ownership: "STUDIO_OWNED", connectionType: "API_CREDENTIALS",
    credentialRef: "test-vault-reference", credentialVersion: 1, environment: "SANDBOX",
    studioId: "studio_test", locationId: "location_test", publicConfig: { recurringPaymentsCertified: true },
  },
  credentials: { apiKey: "fixture-only" },
}
const request: ProviderPaymentRequest = {
  localPaymentId: "payment_test", customerId: "customer_test", amountMinor: 2500, currency: "EUR",
  idempotencyKey: "purchase_test_1", description: "Test class", savePaymentMethod: true,
  savePaymentMethodFor: "CUSTOMER", presentationPreference: "EMBEDDED_WEB",
  returnUrl: "https://staging.example.test/complete", cancelUrl: "https://staging.example.test/cancel", metadata: {},
}
function harness() {
  const checkouts = new Map<string, Record<string, unknown>>()
  const writes: Array<{ method: string; path: string; body: Record<string, unknown> }> = []
  let duplicateSetup = false
  let instrumentActive = true
  const http: ProviderHttpClient = async (url, init) => {
    const parsed = new URL(url)
    const body = init.body ? JSON.parse(init.body) : {}
    const reply = (data: unknown) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(data) })
    if (init.method !== "GET") writes.push({ method: init.method, path: parsed.pathname, body })
    if (parsed.pathname === "/v0.1/checkouts" && init.method === "GET") {
      const rows = [...checkouts.values()].filter(x => x.checkout_reference === parsed.searchParams.get("checkout_reference"))
      return reply(duplicateSetup && String(parsed.searchParams.get("checkout_reference")).startsWith("customer_save_") ? [...rows, ...rows] : rows)
    }
    if (parsed.pathname === "/v0.1/checkouts" && init.method === "POST") {
      assert.ok(body.checkout_reference.length <= 48, "SumUp checkout references must fit the widget-tested limit")
      const id = body.purpose === "SETUP_RECURRING_PAYMENT" ? "setup_test" : "purchase_test"
      const row = { ...body, id, status: "PENDING", hosted_checkout_url: "https://checkout.sumup.com/pay/" + id }
      checkouts.set(id, row)
      return reply(row)
    }
    if (parsed.pathname.endsWith("/payment-instruments")) return reply([{
      token: "fixture-card-token", active: instrumentActive,
      mandate: { status: "active", merchant_code: "M_TEST" }, card: { type: "VISA", last_4_digits: "1111" },
    }])
    const id = parsed.pathname.split("/").at(-1)!
    const row = checkouts.get(id)
    if (row && init.method === "GET") return reply(row)
    if (row && init.method === "PUT") {
      assert.equal(id, "purchase_test", "The verification must never be replayed as a purchase charge")
      assert.equal(body.token, "fixture-card-token")
      assert.equal(body.customer_id, "customer_test")
      Object.assign(row, { status: "PAID", transaction_id: "transaction_test" })
      // Deliberately omit payment_instrument: recovery must bind the exact setup.
      return reply(row)
    }
    throw new Error("Unexpected mock request")
  }
  const adapter = new SumUpPaymentProviderAdapter(http, () => "https://staging.example.test")
  const completeSetup = () => Object.assign(checkouts.get("setup_test")!, {
    status: "PAID", payment_instrument: { token: "fixture-card-token" },
    mandate: { status: "active", merchant_code: "M_TEST" },
  })
  return { adapter, checkouts, writes, completeSetup,
    duplicateSetup: () => { duplicateSetup = true }, revoke: () => { instrumentActive = false },
    purchases: () => writes.filter(x => x.method === "PUT").length }
}

async function main() {
  const fingerprint = (clientId: string) => `setup_${createHash("sha256").update(fingerprintProviderSetupMetadata({ clientId, operationId: "setup_operation_1" })).digest("hex")}`
  const expected = fingerprint("customer_test")
  for (const reference of [expected, expected.slice(0, 64), expected.slice(0, 48)]) {
    assert.equal(matchesProviderSetupFingerprint("SUMUP", reference, expected), true)
    assert.equal(matchesProviderSetupFingerprint("SUMUP", reference, fingerprint("another_customer")), false)
  }
  assert.equal(matchesProviderSetupFingerprint("STRIPE", expected.slice(0, 48), expected), false)
  assert.equal(matchesProviderSetupFingerprint("SUMUP", expected.slice(0, 47), expected), false)
  const h = harness()
  const first = await h.adapter.createCheckoutSession(context, request)
  assert.equal(first.presentation.kind, "EMBEDDED_WEB")
  if (first.presentation.kind !== "EMBEDDED_WEB") throw new Error("Expected widget")
  assert.equal(first.presentation.clientSecret, "setup_test", "Show the separate bank-verification checkout")
  assert.equal(first.providerPaymentId, "checkout:purchase_test", "Track the actual purchase independently")
  assert.equal(first.presentation.fallbackUrl, undefined, "A hosted shortcut must not bypass card verification")
  assert.equal(h.writes.length, 2, "One purchase and one separate setup are created")
  assert.equal(h.checkouts.get("setup_test")?.amount, 1)
  assert.equal(h.purchases(), 0, "Creating the form never takes a purchase payment")
  await h.adapter.createCheckoutSession(context, request)
  assert.equal(h.writes.length, 2, "Retries reuse both immutable checkouts")

  await assert.rejects(() => h.adapter.completeEmbeddedCheckout(context, first.providerPaymentId, "another_setup", request), /different card setup/)
  await assert.rejects(() => h.adapter.completeEmbeddedCheckout(context, first.providerPaymentId, "setup_test", request), /bank's card verification/)
  assert.equal(h.purchases(), 0)
  h.completeSetup()
  for (const override of [
    { customerId: "someone_else" }, { amountMinor: 2600 }, { currency: "GBP" },
    { idempotencyKey: "another_purchase" }, { savePaymentMethod: false }, { storedCredentialUsage: "RECURRING" as const },
  ]) {
    await assert.rejects(() => h.adapter.completeEmbeddedCheckout(context, first.providerPaymentId, "setup_test", { ...request, ...override }))
  }
  assert.equal(h.purchases(), 0, "Mismatched identity and unattended authority cannot trigger a charge")
  const result = await h.adapter.completeEmbeddedCheckout(context, first.providerPaymentId, "setup_test", request)
  assert.equal(result.status, "SUCCEEDED")
  assert.ok(result.paymentMethodId?.startsWith("sumup:"))
  assert.equal(result.mandateId, null, "Saving for checkout does not create recurring authority")
  assert.equal(h.purchases(), 1)
  const recovered = await h.adapter.retrievePayment(context, first.providerPaymentId)
  assert.equal(recovered.paymentMethodId, result.paymentMethodId, "Webhook/return recovery identifies the exact saved card without a token echo")
  await h.adapter.completeEmbeddedCheckout(context, first.providerPaymentId, "setup_test", request)
  assert.equal(h.purchases(), 1, "A completed payment is read, never charged again")
  h.revoke()
  const afterRevocation = await h.adapter.retrievePayment(context, first.providerPaymentId)
  assert.equal(afterRevocation.status, "SUCCEEDED", "Revoking a card does not undo the purchase")
  assert.equal(afterRevocation.paymentMethodId, null, "Recovery cannot save a revoked instrument")

  const pending = { ...context, account: { ...context.account, publicConfig: { recurringPaymentsCertified: false } } }
  const unapproved = harness()
  await assert.rejects(() => unapproved.adapter.createCheckoutSession(pending, request), /approved and certified/)
  assert.equal(unapproved.writes.length, 0)
  await assert.rejects(() => unapproved.adapter.createCheckoutSession(context, { ...request, presentationPreference: "HOSTED_REDIRECT" }), /separate customer-present/)
  assert.equal(unapproved.writes.length, 0)

  const oneOff = harness()
  const noSave = await oneOff.adapter.createCheckoutSession(pending, {
    ...request, savePaymentMethod: false, savePaymentMethodFor: null,
  })
  assert.equal(oneOff.writes.length, 1, "Paying without saving creates only the purchase checkout")
  assert.equal(oneOff.checkouts.has("setup_test"), false, "A one-time wallet/card purchase cannot request tokenization")
  assert.equal(noSave.presentation.kind, "EMBEDDED_WEB")
  if (noSave.presentation.kind !== "EMBEDDED_WEB") throw new Error("Expected one-time widget")
  assert.equal(noSave.presentation.clientSecret, "purchase_test")
  assert.equal(noSave.presentation.providerConfig?.customerCardSetupId, undefined)

  for (const change of [
    { customer_id: "other_customer" }, { merchant_code: "OTHER_MERCHANT" },
    { amount: 2 }, { currency: "GBP" }, { purpose: "CHECKOUT" },
  ]) {
    const wrong = harness()
    await wrong.adapter.createCheckoutSession(context, request)
    wrong.completeSetup()
    Object.assign(wrong.checkouts.get("setup_test")!, change)
    await assert.rejects(() => wrong.adapter.completeEmbeddedCheckout(context, "checkout:purchase_test", "setup_test", request))
    assert.equal(wrong.purchases(), 0)
  }
  const duplicated = harness()
  await duplicated.adapter.createCheckoutSession(context, request)
  duplicated.completeSetup(); duplicated.duplicateSetup()
  await assert.rejects(() => duplicated.adapter.completeEmbeddedCheckout(context, "checkout:purchase_test", "setup_test", request), /duplicate card setups/)
  assert.equal(duplicated.purchases(), 0)
  const revoked = harness()
  await revoked.adapter.createCheckoutSession(context, request)
  revoked.completeSetup(); revoked.revoke()
  await assert.rejects(() => revoked.adapter.completeEmbeddedCheckout(context, "checkout:purchase_test", "setup_test", request))
  assert.equal(revoked.purchases(), 0)

  const longKey = "x".repeat(70)
  const bounded = harness()
  await bounded.adapter.createCheckoutSession(context, { ...request, idempotencyKey: longKey })
  await bounded.adapter.createCheckoutSession(context, { ...request, idempotencyKey: longKey })
  assert.equal(bounded.writes.length, 2, "Long references stay bounded and replay the same checkouts")
  const legacy = harness()
  legacy.checkouts.set("legacy_purchase", {
    id: "legacy_purchase", checkout_reference: longKey, amount: 25, currency: "EUR",
    merchant_code: "M_TEST", customer_id: request.customerId, purpose: "CHECKOUT",
    status: "PENDING", hosted_checkout_url: "https://checkout.sumup.com/pay/legacy_purchase",
  })
  await assert.rejects(() => legacy.adapter.createCheckoutSession(context, { ...request, idempotencyKey: longKey }), /legacy reference.*review/)
  assert.equal(legacy.writes.length, 0, "An old oversized reference must not cause a replacement charge")
  for (const [extra, awaitingPayment] of [
    [{ transactions: [] }, true],
    [{}, false],
    [{ transactions: [], transaction_id: "attempt_1" }, false],
    [{ transactions: [{ id: "attempt_1", status: "PENDING" }] }, false],
  ] as const) {
    const pendingReader = new SumUpPaymentProviderAdapter(async (_url, init) => {
      assert.equal(init.method, "GET")
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({
        id: "pending_test", merchant_code: "M_TEST", amount: 25, currency: "EUR",
        status: "PENDING", ...extra,
      }) }
    })
    const pending = await pendingReader.retrievePayment(context, "checkout:pending_test")
    assert.equal(pending.status, "PROCESSING", "adapter charge-status semantics remain unchanged")
    assert.equal(pending.rawReference?.checkoutAwaitingPayment, awaitingPayment,
      "only an explicit empty transaction list proves no payment attempt exists")
  }
  const failedAttempt = { id: "declined_attempt", status: "FAILED", timestamp: "2026-10-16T14:16:31Z" }
  const paidAttempt = { id: "paid_attempt", status: "SUCCESSFUL", timestamp: "2026-10-16T14:20:07Z" }
  for (const transactions of [[paidAttempt, failedAttempt], [failedAttempt, paidAttempt]]) {
    const reader = new SumUpPaymentProviderAdapter(async (_url, init) => {
      assert.equal(init.method, "GET", "retry reconciliation must never create a new payment")
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({
        id: "retry_test", merchant_code: "M_TEST", amount: 25, currency: "EUR", status: "PAID", transactions,
      }) }
    })
    const result = await reader.retrievePayment(context, "checkout:retry_test")
    assert.equal(result.status, "SUCCEEDED", "an old decline must not mask a canonically paid checkout")
    assert.equal(result.providerChargeId, "paid_attempt", "refund/settlement authority must bind the successful attempt in either array order")
  }
  for (const [extra, expectedStatus, expectedChargeId] of [
    [{ status: "PENDING", transactions: [paidAttempt] }, "PROCESSING", null],
    [{ status: "FAILED", transactions: [{ id: "pending_attempt", status: "PENDING" }, failedAttempt] }, "FAILED", "declined_attempt"],
    [{ status: "PAID", transaction_id: "explicit_attempt", transactions: [paidAttempt, failedAttempt] }, "SUCCEEDED", "explicit_attempt"],
    [{ status: "FAILED", transactions: [{ id: "unknown_one", status: "FAILED" }, { id: "unknown_two", status: "FAILED" }] }, "FAILED", null],
    [{ status: "FAILED", transactions: [{ ...failedAttempt, id: "newer_decline", timestamp: "2026-10-16T14:21:00Z" }, failedAttempt] }, "FAILED", "newer_decline"],
  ] as const) {
    const reader = new SumUpPaymentProviderAdapter(async (_url, init) => {
      assert.equal(init.method, "GET")
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({
        id: "status_authority_test", merchant_code: "M_TEST", amount: 25, currency: "EUR", ...extra,
      }) }
    })
    const result = await reader.retrievePayment(context, "checkout:status_authority_test")
    assert.equal(result.status, expectedStatus, "the canonical checkout status governs fulfillment")
    assert.equal(result.providerChargeId, expectedChargeId, "never guess an attempt from array position")
  }
  for (const extra of [
    { status: "PAID", transactions: [paidAttempt, { ...paidAttempt, id: "second_paid_attempt" }] },
    { status: "FAILED", transactions: [paidAttempt, failedAttempt] },
    { status: "PAID", transaction_id: "declined_attempt", transactions: [paidAttempt, failedAttempt] },
    { status: "PAID", transactions: [failedAttempt] },
  ]) {
    const reader = new SumUpPaymentProviderAdapter(async (_url, init) => {
      assert.equal(init.method, "GET")
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({
        id: "conflict_test", merchant_code: "M_TEST", amount: 25, currency: "EUR", ...extra,
      }) }
    })
    await assert.rejects(() => reader.retrievePayment(context, "checkout:conflict_test"), /review/,
      "conflicting or multiple successful attempts must not silently pick a charge or allow an unpaid retry")
  }
  // A renewing membership saves its card in the same form as its first
  // payment (like Stripe): the verified setup token becomes the renewal mandate.
  const recurringRequest: ProviderPaymentRequest = {
    ...request, savePaymentMethodFor: "MERCHANT", storedCredentialUsage: "RECURRING",
  }
  const membership = harness()
  const started = await membership.adapter.createCheckoutSession(context, recurringRequest)
  if (started.presentation.kind !== "EMBEDDED_WEB") throw new Error("Expected widget")
  assert.equal(started.presentation.clientSecret, "setup_test", "The membership form verifies the card first")
  assert.equal(started.presentation.providerConfig?.cardSetupUsage, "RECURRING")
  assert.equal(membership.purchases(), 0)
  await assert.rejects(() => membership.adapter.completeEmbeddedCheckout(context, started.providerPaymentId, "setup_test", recurringRequest), /bank's card verification/)
  membership.completeSetup()
  const paid = await membership.adapter.completeEmbeddedCheckout(context, started.providerPaymentId, "setup_test", recurringRequest)
  assert.equal(paid.status, "SUCCEEDED")
  assert.equal(paid.customerId, "customer_test")
  assert.ok(paid.paymentMethodId?.startsWith("sumup:"))
  assert.equal(paid.mandateId, "fixture-card-token", "The verified recurring setup is the renewal mandate")
  assert.equal(membership.purchases(), 1, "The first period is charged exactly once")
  await membership.adapter.completeEmbeddedCheckout(context, started.providerPaymentId, "setup_test", recurringRequest)
  assert.equal(membership.purchases(), 1, "A completed membership payment is never charged twice")
  const inactiveMandate = harness()
  await inactiveMandate.adapter.createCheckoutSession(context, recurringRequest)
  inactiveMandate.completeSetup()
  Object.assign(inactiveMandate.checkouts.get("setup_test")!, { mandate: { status: "inactive", merchant_code: "M_TEST" } })
  await assert.rejects(() => inactiveMandate.adapter.completeEmbeddedCheckout(context, "checkout:purchase_test", "setup_test", recurringRequest))
  assert.equal(inactiveMandate.purchases(), 0, "No mandate, no membership charge")
  const unstated = harness()
  const unstatedStart = await unstated.adapter.createCheckoutSession(context, { ...recurringRequest, savePaymentMethodFor: undefined })
  if (unstatedStart.presentation.kind !== "EMBEDDED_WEB") throw new Error("Expected widget")
  assert.equal(unstatedStart.presentation.providerConfig?.cardSetupUsage, "RECURRING", "An unstated owner is the studio's renewal authority")
  for (const unsafe of [
    { ...recurringRequest, storedCredentialUsage: undefined },
    { ...recurringRequest, storedCredentialUsage: "UNSCHEDULED" as const },
    { ...recurringRequest, presentationPreference: "HOSTED_REDIRECT" as const },
    { ...recurringRequest, customerId: null },
  ]) {
    const refused = harness()
    await assert.rejects(() => refused.adapter.createCheckoutSession(context, unsafe))
    assert.equal(refused.writes.length, 0)
  }
  const uncertified = harness()
  await assert.rejects(() => uncertified.adapter.createCheckoutSession(pending, recurringRequest), /approved and certified/)
  assert.equal(uncertified.writes.length, 0)

  console.log("SumUp separate save-then-pay identity, approval, recovery and duplicate-charge safeguards passed")
}
main().catch(error => { console.error(error); process.exitCode = 1 })
