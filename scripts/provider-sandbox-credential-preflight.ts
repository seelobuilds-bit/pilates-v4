type ProbeResult = Readonly<{
  provider: string
  account: string
  currency?: string | null
  country?: string | null
  note?: string
}>

type ProbeReport =
  | Readonly<{ provider: string; ok: true; result: ProbeResult }>
  | Readonly<{ provider: string; ok: false; error: string }>

const timeoutMs = 15_000

function required(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

function sandboxGuard(condition: boolean, message: string) {
  if (!condition) throw new Error(message)
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Provider returned invalid JSON")
  }
  return value as Record<string, unknown>
}

function nested(value: unknown, key: string) {
  const parent = object(value)
  return object(parent[key])
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

async function providerJson(
  provider: string,
  url: string,
  init: RequestInit
) {
  const response = await providerResponse(url, init)
  if (!response.ok) {
    throw new Error(`${provider} returned HTTP ${response.status}`)
  }
  if (response.data === null) {
    throw new Error(`${provider} returned invalid JSON`)
  }
  return response.data
}

async function providerResponse(url: string, init: RequestInit) {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  })
  const raw = await response.text()
  let data: unknown = null
  try {
    data = raw ? JSON.parse(raw) as unknown : null
  } catch {
    data = null
  }
  return { ok: response.ok, status: response.status, data }
}

async function stripeProbe(): Promise<ProbeResult> {
  const secretKey = required("PAYMENT_TEST_STRIPE_SECRET_KEY")
  sandboxGuard(secretKey.startsWith("sk_test_"), "Stripe credential is not a test key")
  const account = object(await providerJson("Stripe", "https://api.stripe.com/v1/account", {
    method: "GET",
    headers: { Authorization: `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}` },
  }))
  const id = text(account.id)
  if (!id?.startsWith("acct_")) throw new Error("Stripe did not return an account ID")
  return {
    provider: "STRIPE",
    account: id,
    currency: text(account.default_currency),
    country: text(account.country),
    note: account.charges_enabled === true ? "charges enabled" : "test key valid; charges not enabled",
  }
}

async function revolutProbe(): Promise<ProbeResult> {
  const apiKey = required("PAYMENT_TEST_REVOLUT_API_KEY")
  sandboxGuard(apiKey.startsWith("sk_"), "Revolut credential is not a Sandbox Secret API key")
  await providerJson("Revolut", "https://sandbox-merchant.revolut.com/api/orders?limit=1", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Revolut-Api-Version": "2026-04-20",
    },
  })
  return {
    provider: "REVOLUT",
    account: required("PAYMENT_TEST_REVOLUT_MERCHANT_REFERENCE"),
    note: "sandbox Merchant API authenticated",
  }
}

async function mollieProbe(): Promise<ProbeResult> {
  const apiKey = required("PAYMENT_TEST_MOLLIE_API_KEY")
  sandboxGuard(apiKey.startsWith("test_"), "Mollie credential is not a test key")
  const expected = required("PAYMENT_TEST_MOLLIE_PROFILE_ID")
  const headers = { Authorization: `Bearer ${apiKey}` }
  const direct = await providerResponse("https://api.mollie.com/v2/profiles/me", {
    method: "GET",
    headers,
  })
  if (!direct.ok) {
    throw new Error(`Mollie returned HTTP ${direct.status} for the current API-key profile`)
  }
  if (!direct.data) throw new Error("Mollie returned invalid JSON")
  const profile = object(direct.data)
  const id = text(profile.id)
  if (id !== expected) throw new Error("Mollie key returned a different profile")
  return {
    provider: "MOLLIE",
    account: id,
    note: text(profile.status) || "profile authenticated",
  }
}

async function squareProbe(): Promise<ProbeResult> {
  const applicationId = required("PAYMENT_TEST_SQUARE_APPLICATION_ID")
  sandboxGuard(applicationId.startsWith("sandbox-"), "Square application is not sandbox")
  const accessToken = required("PAYMENT_TEST_SQUARE_ACCESS_TOKEN")
  const expected = required("PAYMENT_TEST_SQUARE_LOCATION_ID")
  const response = object(await providerJson("Square", `https://connect.squareupsandbox.com/v2/locations/${encodeURIComponent(expected)}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Square-Version": "2026-07-15",
    },
  }))
  const location = nested(response, "location")
  const id = text(location.id)
  if (id !== expected) throw new Error("Square token returned a different location")
  return {
    provider: "SQUARE",
    account: id,
    currency: text(location.currency),
    country: text(location.country),
    note: text(location.status) || "location authenticated",
  }
}

async function paypalProbe(): Promise<ProbeResult> {
  const clientId = required("PAYMENT_TEST_PAYPAL_CLIENT_ID")
  const clientSecret = required("PAYMENT_TEST_PAYPAL_CLIENT_SECRET")
  const token = object(await providerJson("PayPal", "https://api-m.sandbox.paypal.com/v1/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  }))
  const accessToken = text(token.access_token)
  if (!accessToken) throw new Error("PayPal did not return a sandbox access token")
  const now = new Date()
  const to = new Date(now.getTime() - 3 * 60 * 60 * 1000)
  const from = new Date(to.getTime() - 24 * 60 * 60 * 1000)
  const transactionQuery = new URLSearchParams({
    start_date: from.toISOString(),
    end_date: to.toISOString(),
    fields: "transaction_info",
    page_size: "1",
    page: "1",
  })
  await providerJson("PayPal", `https://api-m.sandbox.paypal.com/v1/reporting/transactions?${transactionQuery}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      "Accept-Language": "en_US",
      "Content-Type": "application/json",
      "PayPal-Enforce-ISO8601-Format": "true",
    },
  })
  return {
    provider: "PAYPAL",
    account: clientId,
    note: "sandbox REST app authenticated",
  }
}

async function sumUpProbe(): Promise<ProbeResult> {
  const apiKey = required("PAYMENT_TEST_SUMUP_API_KEY")
  const configuredCode = required("PAYMENT_TEST_SUMUP_MERCHANT_CODE")
  const me = object(await providerJson("SumUp", "https://api.sumup.com/v0.1/me", {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}` },
  }))
  const merchantProfile = me.merchant_profile ? object(me.merchant_profile) : null
  const discoveredCode = merchantProfile ? text(merchantProfile.merchant_code) : null
  // SumUp developer API keys can identify the developer's live profile at
  // /me while still granting access to the explicitly configured sandbox
  // merchant. Checkout routing is pinned to that configured merchant code, so
  // validate the exact sandbox merchant rather than silently switching to the
  // /me profile.
  const merchant = object(await providerJson("SumUp", `https://api.sumup.com/v1/merchants/${encodeURIComponent(configuredCode)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}` },
  }))
  const returnedCode = text(merchant.merchant_code)
  if (returnedCode !== configuredCode) throw new Error("SumUp key returned a different merchant code")
  sandboxGuard(merchant.sandbox === true, "SumUp merchant is not marked as sandbox")
  return {
    provider: "SUMUP",
    account: configuredCode,
    currency: text(merchant.default_currency),
    country: text(merchant.country),
    note: discoveredCode && discoveredCode !== configuredCode
      ? "configured sandbox merchant authenticated; /me identifies the associated developer profile"
      : "sandbox merchant API authenticated",
  }
}

async function main() {
  const probes: ReadonlyArray<readonly [string, () => Promise<ProbeResult>]> = [
    ["STRIPE", stripeProbe],
    ["REVOLUT", revolutProbe],
    ["MOLLIE", mollieProbe],
    ["SQUARE", squareProbe],
    ["PAYPAL", paypalProbe],
    ["SUMUP", sumUpProbe],
  ]
  const reports: ProbeReport[] = []
  for (const [provider, probe] of probes) {
    try {
      reports.push({ provider, ok: true, result: await probe() })
    } catch (error) {
      reports.push({
        provider,
        ok: false,
        error: error instanceof Error ? error.message : `${provider} credential check failed`,
      })
    }
  }
  const ok = reports.every((report) => report.ok)
  console.log(JSON.stringify({ ok, reports }, null, 2))
  if (!ok) process.exitCode = 1
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Sandbox credential preflight failed")
  process.exitCode = 1
})
