import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()

function readSource(relativePath) {
  return readFileSync(join(root, relativePath), "utf8")
}

function sourceBetween(source, startMarker, endMarker, label) {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start + startMarker.length)
  assert.notEqual(start, -1, `${label} should contain ${startMarker}`)
  assert.notEqual(end, -1, `${label} should contain ${endMarker}`)
  return source.slice(start, end)
}

const bookingPages = [
  ["direct booking", "src/app/(booking)/[subdomain]/book/page.tsx"],
  ["booking embed", "src/app/(booking)/[subdomain]/embed/page.tsx"],
]

for (const [label, relativePath] of bookingPages) {
  const source = readSource(relativePath)

  const authentication = sourceBetween(
    source,
    "async function handleAuth",
    "async function handleLogout",
    `${label} authentication`,
  )
  const passwordResetGuard = authentication.indexOf("data?.requiresPasswordReset")
  const clientPublication = authentication.indexOf("setClient(profile)")
  assert.ok(passwordResetGuard >= 0, `${label} should handle a required password reset`)
  assert.ok(clientPublication > passwordResetGuard, `${label} should redirect before publishing the client`)
  assert.match(
    authentication.slice(passwordResetGuard, clientPublication),
    // An offer link adds "come back to the offer" to the same reset address.
    /router\.push\([^\n]*\bdata\.redirectTo\b[^\n]*\)\s*return/,
    `${label} should follow the password-reset redirect instead of treating it as a completed login`,
  )
  assert.match(
    authentication,
    /fetchFreshClientProfile\(subdomain, data\.token\)[\s\S]*setClient\(profile\)/,
    `${label} should publish a fresh canonical profile rather than the login payload`,
  )

  const paymentInitialization = sourceBetween(
    source,
    "// Create PaymentIntent when user is logged in and on checkout step with Stripe enabled",
    "\n  useEffect(() => {\n    if (step !== \"checkout\") return",
    `${label} payment initialization`,
  )
  assert.match(
    paymentInitialization,
    /paymentIntentRetryKey/,
    `${label} should rerun payment initialization when the client retries`,
  )

  const retryBlock = sourceBetween(
    source,
    ") : paymentError ? (",
    ") : clientSecret && stripePublishableKey ? (",
    `${label} payment retry`,
  )
  assert.match(
    retryBlock,
    /setPaymentIntentRetryKey\(\(attempt\) => attempt \+ 1\)/,
    `${label} Try Again button should trigger a new payment initialization attempt`,
  )
}

const embedSource = readSource("src/app/(booking)/[subdomain]/embed/page.tsx")
const clientBrowserSessionSource = readSource("src/lib/client-browser-session.ts")
assert.match(
  embedSource,
  /function getStoredClientAuthHeaders\(subdomain: string\)[\s\S]*return storedClientAuthHeaders\(subdomain\)/,
  "booking embed should delegate bearer authentication to the shared client-session helper",
)
assert.match(
  clientBrowserSessionSource,
  /function clientTokenStorageKey\(subdomain: string\)[\s\S]*`embed_client_token:\$\{subdomain\}`/,
  "client-session authentication should keep stored tokens scoped to the studio subdomain",
)
assert.match(
  clientBrowserSessionSource,
  /function storedClientAuthHeaders\(subdomain: string\)[\s\S]*readStoredClientToken\(subdomain\)[\s\S]*Authorization: `Bearer \$\{token\}`/,
  "client-session authentication should build bearer authentication from the stored client token",
)

const embedAuthentication = sourceBetween(
  embedSource,
  "async function handleAuth",
  "async function handleLogout",
  "booking embed authentication",
)
assert.match(
  embedAuthentication,
  /storeClientToken\(subdomain, data\.token\)/,
  "booking embed should persist the exact token returned by authentication",
)

const embedConfirmation = sourceBetween(
  embedSource,
  "async function handlePaymentSuccess",
  "// Handle Express Checkout",
  "booking embed payment confirmation",
)
assert.match(embedConfirmation, /\/confirm-credit-purchase/)
assert.match(
  embedConfirmation,
  /headers:\s*\{[\s\S]*\.\.\.getStoredClientAuthHeaders\(subdomain\)[\s\S]*\}/,
  "booking embed should authenticate credit confirmation after Stripe succeeds",
)

const embedSavedCard = sourceBetween(
  embedSource,
  "async function handleSavedCardPayment",
  "\n\n  return (",
  "booking embed saved-card payment",
)
assert.match(embedSavedCard, /\/charge-saved-card/)
assert.match(
  embedSavedCard,
  /headers:\s*\{[\s\S]*\.\.\.getStoredClientAuthHeaders\(subdomain\)[\s\S]*\}/,
  "booking embed should authenticate saved-card charges",
)
assert.match(
  embedSavedCard,
  /await handlePaymentSuccess\(data\.paymentIntentId\)/,
  "booking embed should confirm a successful saved-card charge",
)

const embedPaymentInitialization = sourceBetween(
  embedSource,
  "// Create PaymentIntent when user is logged in and on checkout step with Stripe enabled",
  "\n  useEffect(() => {\n    if (step !== \"checkout\") return",
  "booking embed payment initialization",
)
assert.match(embedPaymentInitialization, /\/create-credit-purchase-intent/)
assert.match(
  embedPaymentInitialization,
  /headers:\s*\{[\s\S]*\.\.\.getStoredClientAuthHeaders\(subdomain\)[\s\S]*\}/,
  "booking embed should authenticate credit PaymentIntent creation",
)

// The two customer credit-purchase endpoints accept either the browser client
// token or a strictly scoped native client token through a shared helper. The
// helper itself must still fall back to the browser token check.
const creditPurchaseClientAuth = readSource("src/lib/credit-purchase-client-auth.ts")
assert.match(
  creditPurchaseClientAuth,
  /verifyClientTokenFromRequest\(request, expected\.studioSubdomain\)/,
  "credit purchase client auth helper should verify the browser client token",
)
assert.match(
  creditPurchaseClientAuth,
  /decoded\.actorType !== "CLIENT"[\s\S]*decoded\.studioId !== expected\.studioId/,
  "credit purchase client auth helper should reject non-client or cross-studio native tokens",
)

for (const relativePath of [
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
  "src/app/api/booking/[subdomain]/confirm-credit-purchase/route.ts",
]) {
  assert.match(
    readSource(relativePath),
    /resolveCreditPurchaseClientIdentity\(request, \{/,
    `${relativePath} should continue to require an authenticated client`,
  )
}

assert.match(
  readSource("src/app/api/booking/[subdomain]/charge-saved-card/route.ts"),
  /verifyClientTokenFromRequest\(request, subdomain\)/,
  "src/app/api/booking/[subdomain]/charge-saved-card/route.ts should continue to require an authenticated client",
)

console.log("Booking credit authentication regression logic passed.")
