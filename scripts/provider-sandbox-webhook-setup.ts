import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseEnv } from "node:util"
import { randomUUID } from "node:crypto"

const EXPECTED_BRANCH = "codex/provider-agnostic-payments"
const TEST_ENV_PATH = resolve(process.cwd(), ".env.payment-tests.local")
const STAGING_ORIGIN = "https://staging.thecurrent.app"
const REVOLUT_WEBHOOK_EVENTS = [
  "ORDER_COMPLETED",
  "ORDER_AUTHORISED",
  "ORDER_CANCELLED",
  "ORDER_FAILED",
  "ORDER_PAYMENT_AUTHENTICATION_CHALLENGED",
  "ORDER_PAYMENT_AUTHENTICATED",
  "ORDER_PAYMENT_DECLINED",
  "ORDER_PAYMENT_FAILED",
  "DISPUTE_ACTION_REQUIRED",
  "DISPUTE_UNDER_REVIEW",
  "DISPUTE_WON",
  "DISPUTE_LOST",
] as const

function required(environment: Readonly<Record<string, string | undefined>>, name: string) {
  const value = environment[name]?.trim()
  assert.ok(value, `${name} is required`)
  assert.equal(/[\r\n\0]/.test(value), false, `${name} is invalid`)
  return value
}

function record(value: unknown): Record<string, unknown> {
  assert.ok(value && typeof value === "object" && !Array.isArray(value), "Provider returned an invalid object")
  return value as Record<string, unknown>
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

async function providerJson(provider: string, url: string, init: RequestInit) {
  const response = await fetch(url, init)
  const raw = await response.text()
  let payload: unknown = {}
  if (raw) {
    try { payload = JSON.parse(raw) } catch { payload = {} }
  }
  if (!response.ok) {
    const body = payload && typeof payload === "object" ? payload as Record<string, unknown> : {}
    const safeCode = text(body.code) || text(body.name) || text(body.error)
    throw new Error(`${provider} webhook request failed with HTTP ${response.status}${safeCode ? ` (${safeCode})` : ""}`)
  }
  return payload
}

function webhookUrl(provider: string, accountId: string) {
  assert.match(accountId, /^[a-z0-9]+$/)
  return `${STAGING_ORIGIN}/api/payments/webhooks/${provider.toUpperCase()}/${accountId}`
}

function updateTestEnvironment(updates: Readonly<Record<string, string>>) {
  const before = readFileSync(TEST_ENV_PATH, "utf8")
  assert.equal(statSync(TEST_ENV_PATH).mode & 0o077, 0, "The test environment file must remain owner-only")
  const pending = new Map(Object.entries(updates))
  const lines = before.split(/\r?\n/).map((line) => {
    const match = line.match(/^([A-Z0-9_]+)=/)
    if (!match || !pending.has(match[1])) return line
    const value = pending.get(match[1])!
    pending.delete(match[1])
    return `${match[1]}=${JSON.stringify(value)}`
  })
  if (pending.size) {
    lines.push("", "# Provider-generated sandbox webhook configuration.")
    for (const [name, value] of pending) lines.push(`${name}=${JSON.stringify(value)}`)
  }
  const temporaryPath = `${TEST_ENV_PATH}.tmp-${process.pid}`
  writeFileSync(temporaryPath, `${lines.join("\n").replace(/\n+$/, "")}\n`, { mode: 0o600 })
  chmodSync(temporaryPath, 0o600)
  renameSync(temporaryPath, TEST_ENV_PATH)
  chmodSync(TEST_ENV_PATH, 0o600)
}

async function stripeWebhook(environment: Readonly<Record<string, string | undefined>>, url: string) {
  const secretKey = required(environment, "PAYMENT_TEST_STRIPE_SECRET_KEY")
  const headers = { Authorization: `Bearer ${secretKey}` }
  const listed = record(await providerJson("Stripe", "https://api.stripe.com/v1/webhook_endpoints?limit=100", { method: "GET", headers }))
  const storedId = environment.PAYMENT_TEST_STRIPE_WEBHOOK_ENDPOINT_ID?.trim()
  const existing = (Array.isArray(listed.data) ? listed.data : []).map(record).find((item) =>
    text(item.url) === url || (storedId && text(item.id) === storedId)
  )
  if (existing) {
    const existingId = text(existing.id)
    const storedSecret = environment.PAYMENT_TEST_STRIPE_WEBHOOK_SECRET?.trim()
    assert.ok(existingId && storedId === existingId && storedSecret, "A Stripe endpoint already exists but its one-time signing secret is not in the local test environment")
    if (text(existing.url) !== url) {
      await providerJson("Stripe", `https://api.stripe.com/v1/webhook_endpoints/${encodeURIComponent(existingId)}`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ url }),
      })
    }
    return { id: existingId, secret: storedSecret, created: false }
  }
  const body = new URLSearchParams({
    url,
    description: "CURRENT provider-agnostic payments staging certification",
  })
  for (const event of [
    "payment_intent.succeeded",
    "payment_intent.payment_failed",
    "payment_intent.processing",
    "payment_intent.canceled",
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "checkout.session.async_payment_failed",
    "setup_intent.succeeded",
    "setup_intent.setup_failed",
    "charge.refunded",
    "charge.dispute.created",
    "charge.dispute.updated",
    "charge.dispute.closed",
    "payment_method.detached",
  ]) body.append("enabled_events[]", event)
  const created = record(await providerJson("Stripe", "https://api.stripe.com/v1/webhook_endpoints", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
    body,
  }))
  const id = text(created.id)
  const secret = text(created.secret)
  assert.ok(id && secret, "Stripe did not return the new endpoint signing secret")
  return { id, secret, created: true }
}

async function revolutWebhook(environment: Readonly<Record<string, string | undefined>>, url: string) {
  const headers = {
    Authorization: `Bearer ${required(environment, "PAYMENT_TEST_REVOLUT_API_KEY")}`,
    "Revolut-Api-Version": "2026-04-20",
    "Content-Type": "application/json",
  }
  const baseUrl = "https://sandbox-merchant.revolut.com/api/webhooks"
  const listed = record(await providerJson("Revolut", baseUrl, { method: "GET", headers }))
  const storedId = environment.PAYMENT_TEST_REVOLUT_WEBHOOK_ID?.trim()
  const existing = (Array.isArray(listed.webhooks) ? listed.webhooks : []).map(record).find((item) =>
    text(item.url) === url || (storedId && text(item.id) === storedId)
  )
  let details = existing
    ? record(await providerJson("Revolut", `${baseUrl}/${encodeURIComponent(text(existing.id) || "")}`, { method: "GET", headers }))
    : record(await providerJson("Revolut", baseUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          url,
          events: REVOLUT_WEBHOOK_EVENTS,
        }),
      }))
  const currentEvents = Array.isArray(details.events)
    ? details.events.filter((event): event is string => typeof event === "string")
    : []
  const revolutWebhookNeedsUpdate =
    text(details.url) !== url ||
    REVOLUT_WEBHOOK_EVENTS.some((event) => !currentEvents.includes(event)) ||
    currentEvents.some((event) => !REVOLUT_WEBHOOK_EVENTS.includes(event as typeof REVOLUT_WEBHOOK_EVENTS[number]))
  if (existing && revolutWebhookNeedsUpdate) {
    details = record(await providerJson("Revolut", `${baseUrl}/${encodeURIComponent(text(details.id) || "")}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        url,
        events: REVOLUT_WEBHOOK_EVENTS,
      }),
    }))
  }
  const id = text(details.id)
  const secret = text(details.signing_secret)
  assert.ok(id && secret, "Revolut did not return the webhook signing secret")
  return { id, secret, created: !existing }
}

async function squareWebhook(environment: Readonly<Record<string, string | undefined>>, url: string) {
  const headers = {
    Authorization: `Bearer ${required(environment, "PAYMENT_TEST_SQUARE_ACCESS_TOKEN")}`,
    "Square-Version": "2026-07-15",
    "Content-Type": "application/json",
  }
  const baseUrl = "https://connect.squareupsandbox.com/v2/webhooks/subscriptions"
  const listed = record(await providerJson("Square", `${baseUrl}?limit=100`, { method: "GET", headers }))
  const storedId = environment.PAYMENT_TEST_SQUARE_WEBHOOK_SUBSCRIPTION_ID?.trim()
  const existing = (Array.isArray(listed.subscriptions) ? listed.subscriptions : []).map(record).find((item) =>
    text(item.notification_url) === url || (storedId && text(item.id) === storedId)
  )
  let details = existing
    ? record(await providerJson("Square", `${baseUrl}/${encodeURIComponent(text(existing.id) || "")}`, { method: "GET", headers }))
    : record(await providerJson("Square", baseUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          idempotency_key: randomUUID(),
          subscription: {
            name: "CURRENT staging provider certification",
            enabled: true,
            notification_url: url,
            event_types: [
              "payment.created",
              "payment.updated",
              "refund.created",
              "refund.updated",
              "dispute.created",
              "dispute.state.updated",
            ],
          },
        }),
      }))
  const currentSubscription = record(details.subscription || details)
  if (existing && text(currentSubscription.notification_url) !== url) {
    await providerJson("Square", `${baseUrl}/${encodeURIComponent(text(currentSubscription.id) || "")}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ subscription: { notification_url: url } }),
    })
    details = record(await providerJson("Square", `${baseUrl}/${encodeURIComponent(text(currentSubscription.id) || "")}`, { method: "GET", headers }))
  }
  const subscription = record(details.subscription || details)
  const id = text(subscription.id)
  const secret = text(subscription.signature_key)
  assert.ok(id && secret, "Square did not return the webhook signature key")
  return { id, secret, created: !existing }
}

async function paypalAccessToken(environment: Readonly<Record<string, string | undefined>>) {
  const clientId = required(environment, "PAYMENT_TEST_PAYPAL_CLIENT_ID")
  const clientSecret = required(environment, "PAYMENT_TEST_PAYPAL_CLIENT_SECRET")
  const payload = record(await providerJson("PayPal", "https://api-m.sandbox.paypal.com/v1/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  }))
  return required({ accessToken: text(payload.access_token) || undefined }, "accessToken")
}

async function paypalWebhook(environment: Readonly<Record<string, string | undefined>>, url: string) {
  const headers = {
    Authorization: `Bearer ${await paypalAccessToken(environment)}`,
    "Content-Type": "application/json",
  }
  const baseUrl = "https://api-m.sandbox.paypal.com/v1/notifications/webhooks"
  const listed = record(await providerJson("PayPal", `${baseUrl}?page_size=20`, { method: "GET", headers }))
  const storedId = environment.PAYMENT_TEST_PAYPAL_WEBHOOK_ID?.trim()
  const existing = (Array.isArray(listed.webhooks) ? listed.webhooks : []).map(record).find((item) =>
    text(item.url) === url || (storedId && text(item.id) === storedId)
  )
  if (existing) {
    const id = text(existing.id)
    assert.ok(id, "PayPal returned an invalid existing webhook")
    if (text(existing.url) !== url) {
      try {
        await providerJson("PayPal", `${baseUrl}/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers,
          body: JSON.stringify([{ op: "replace", path: "/url", value: url }]),
        })
      } catch (error) {
        // PayPal treats URL path casing as equivalent and can reject a casing-only
        // change as an already-existing URL. Next's provider route accepts either
        // casing and PayPal signs against the webhook ID, not the URL string.
        if (!(error instanceof Error) || !error.message.includes("WEBHOOK_URL_ALREADY_EXISTS")) throw error
      }
    }
    return { id, created: false }
  }
  const created = record(await providerJson("PayPal", baseUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      url,
      event_types: [
        "CHECKOUT.ORDER.APPROVED",
        "CHECKOUT.ORDER.COMPLETED",
        "PAYMENT.CAPTURE.COMPLETED",
        "PAYMENT.CAPTURE.DENIED",
        "PAYMENT.CAPTURE.PENDING",
        "PAYMENT.CAPTURE.REFUNDED",
        "PAYMENT.CAPTURE.REVERSED",
        "PAYMENT.REFUND.COMPLETED",
        "PAYMENT.REFUND.FAILED",
        "VAULT.PAYMENT-TOKEN.CREATED",
        "VAULT.PAYMENT-TOKEN.DELETED",
        "CUSTOMER.DISPUTE.CREATED",
        "CUSTOMER.DISPUTE.UPDATED",
        "CUSTOMER.DISPUTE.RESOLVED",
      ].map((name) => ({ name })),
    }),
  }))
  const id = text(created.id)
  assert.ok(id, "PayPal did not return the webhook ID")
  return { id, created: true }
}

async function main() {
  assert.equal(execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(), EXPECTED_BRANCH)
  assert.equal(process.env.PAYMENT_PROVIDER_SANDBOX_WEBHOOK_SETUP, "true", "Set PAYMENT_PROVIDER_SANDBOX_WEBHOOK_SETUP=true explicitly")
  const environment = parseEnv(readFileSync(TEST_ENV_PATH, "utf8"))
  const urls = {
    stripe: webhookUrl("stripe", required(environment, "PAYMENT_TEST_STRIPE_PROVIDER_ACCOUNT_ID")),
    revolut: webhookUrl("revolut", required(environment, "PAYMENT_TEST_REVOLUT_PROVIDER_ACCOUNT_ID")),
    mollie: webhookUrl("mollie", required(environment, "PAYMENT_TEST_MOLLIE_PROVIDER_ACCOUNT_ID")),
    square: webhookUrl("square", required(environment, "PAYMENT_TEST_SQUARE_PROVIDER_ACCOUNT_ID")),
    paypal: webhookUrl("paypal", required(environment, "PAYMENT_TEST_PAYPAL_PROVIDER_ACCOUNT_ID")),
  }
  for (const url of Object.values(urls)) {
    const parsed = new URL(url)
    assert.equal(parsed.origin, STAGING_ORIGIN)
    assert.ok(parsed.pathname.startsWith("/api/payments/webhooks/"))
  }

  const stripe = await stripeWebhook(environment, urls.stripe)
  updateTestEnvironment({
    PAYMENT_TEST_STRIPE_WEBHOOK_URL: urls.stripe,
    PAYMENT_TEST_STRIPE_WEBHOOK_ENDPOINT_ID: stripe.id,
    PAYMENT_TEST_STRIPE_WEBHOOK_SECRET: stripe.secret,
  })
  const afterStripe = parseEnv(readFileSync(TEST_ENV_PATH, "utf8"))
  const revolut = await revolutWebhook(afterStripe, urls.revolut)
  updateTestEnvironment({
    PAYMENT_TEST_REVOLUT_WEBHOOK_URL: urls.revolut,
    PAYMENT_TEST_REVOLUT_WEBHOOK_ID: revolut.id,
    PAYMENT_TEST_REVOLUT_WEBHOOK_SECRET: revolut.secret,
    PAYMENT_TEST_MOLLIE_WEBHOOK_URL: urls.mollie,
  })
  const afterRevolut = parseEnv(readFileSync(TEST_ENV_PATH, "utf8"))
  const square = await squareWebhook(afterRevolut, urls.square)
  updateTestEnvironment({
    PAYMENT_TEST_SQUARE_WEBHOOK_URL: urls.square,
    PAYMENT_TEST_SQUARE_WEBHOOK_SUBSCRIPTION_ID: square.id,
    PAYMENT_TEST_SQUARE_WEBHOOK_SIGNATURE_KEY: square.secret,
  })
  const afterSquare = parseEnv(readFileSync(TEST_ENV_PATH, "utf8"))
  const paypal = await paypalWebhook(afterSquare, urls.paypal)
  updateTestEnvironment({
    PAYMENT_TEST_PAYPAL_WEBHOOK_URL: urls.paypal,
    PAYMENT_TEST_PAYPAL_WEBHOOK_ID: paypal.id,
  })
  console.log(JSON.stringify({
    ok: true,
    environment: "sandbox",
    targetHost: "staging.thecurrent.app",
    providers: {
      stripe: { endpointId: stripe.id, created: stripe.created },
      revolut: { endpointId: revolut.id, created: revolut.created },
      mollie: { registration: "per-transaction webhook URL" },
      square: { endpointId: square.id, created: square.created },
      paypal: { endpointId: paypal.id, created: paypal.created },
    },
    secretsPrinted: false,
    localEnvironmentUpdated: true,
  }, null, 2))
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Sandbox webhook setup failed")
  process.exitCode = 1
})
