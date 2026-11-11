import assert from "node:assert/strict"
import fs from "node:fs"

const demoReadOnlySource = fs.readFileSync("src/lib/demo-read-only.ts", "utf8")
const accountPageSource = fs.readFileSync("src/app/(booking)/[subdomain]/account/page.tsx", "utf8")
const bookingPageSource = fs.readFileSync("src/app/(booking)/[subdomain]/book/page.tsx", "utf8")
const browserSessionSource = fs.readFileSync("src/lib/client-browser-session.ts", "utf8")
const createPaymentIntentSource = fs.readFileSync(
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "utf8"
)
const confirmPaymentSource = fs.readFileSync(
  "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
  "utf8"
)

assert.match(
  demoReadOnlySource,
  /DEMO_READ_ONLY_EXEMPT_API_PREFIXES\s*=\s*\[[\s\S]*"\/api\/booking"/,
  "Client-facing booking APIs should not be blocked by demo owner read-only middleware"
)

assert.match(
  accountPageSource,
  /storeClientToken\(subdomain, data\.token\)/,
  "Member account login should persist the same client token used by the booking embed"
)

assert.match(
  browserSessionSource,
  /clientTokenStorageKey[\s\S]*`embed_client_token:\$\{subdomain\}`[\s\S]*readStorageValue\(getBrowserLocalStorage\(\), clientTokenStorageKey\(subdomain\)\)/,
  "Member account page should safely reuse an existing booking embed client token"
)

assert.match(
  browserSessionSource,
  /writeStorageValue\(storage, key, token\)[\s\S]{0,260}removeStorageValue\(storage, key\)/,
  "A full or unavailable local storage must not turn a successful login into an error"
)

assert.match(
  browserSessionSource,
  /Authorization: `Bearer \$\{activeToken\}`/,
  "Member account API calls should support bearer auth when cookies are unavailable or stale"
)

assert.match(
  bookingPageSource,
  /storeClientToken\(subdomain, data\.token\)/,
  "Main booking login should update the same client token used by the account page"
)

assert.match(
  bookingPageSource,
  /function getStoredClientAuthHeaders[\s\S]{0,180}return storedClientAuthHeaders\(subdomain\)/,
  "Main booking APIs should use the same bearer identity as the account page"
)

assert.match(
  browserSessionSource,
  /\/me`, \{[\s\S]{0,180}Authorization: `Bearer \$\{activeToken\}`[\s\S]{0,180}cache: "no-store"/,
  "Main booking should refresh the authoritative client balance without a stale cache"
)

assert.match(
  bookingPageSource,
  /\/slots\?classSessionId=[\s\S]{0,220}headers: getStoredClientAuthHeaders\(subdomain\)/,
  "Deep-linked class availability should use the same member identity"
)

assert.equal(
  [...bookingPageSource.matchAll(/\/slots\?\$\{searchParams\}`,[\s\S]{0,120}headers: getStoredClientAuthHeaders\(subdomain\)/g)].length,
  2,
  "Both calendar slot views should use the same member identity"
)

assert.match(
  bookingPageSource,
  /const requestVersion = \+\+authRequestVersionRef\.current[\s\S]{0,1400}requestVersion !== authRequestVersionRef\.current[\s\S]{0,140}setClient\(data\)/,
  "A stale /me response must not overwrite a newer client login"
)
assert.ok(
  [...bookingPageSource.matchAll(/(?:\+\+authRequestVersionRef\.current|authRequestVersionRef\.current \+= 1)/g)].length >= 5,
  "Login and logout must invalidate /me requests both before and after their network transitions"
)
assert.match(
  bookingPageSource,
  /fetchFreshClientProfile\(subdomain, data\.token\)[\s\S]{0,800}setClient\(profile\)/,
  "Login must refetch and publish the canonical profile using the returned token"
)
assert.match(
  bookingPageSource,
  /res\.status === 401[\s\S]{0,180}clearExpiredClientSession\(subdomain\)/,
  "Expired client sessions should clear both browser token and cookie"
)

// Since Nov 2026 create-payment-intent needs a sign-in (guest-by-email checkout removed); confirm
// payment keeps its guest fallback so a member coming back from a bank page can always finish.
for (const [label, source] of [
  ["confirm payment", confirmPaymentSource],
] as const) {
  assert.match(
    source,
    /verifyClientTokenFromRequest\(request, subdomain\)/,
    `${label} should resolve the shared bearer-or-cookie client identity`
  )
  assert.match(
    source,
    /decoded && decoded\.studioId !== studio\.id/,
    `${label} should reject a client token issued for another studio`
  )
  assert.doesNotMatch(
    source,
    /if \(!decoded\)[\s\S]{0,180}(?:status:\s*401|Not authenticated|sign in)/,
    `${label} should preserve the existing unauthenticated guest fallback`
  )
}

assert.match(
  createPaymentIntentSource,
  /if \(!decoded\) \{[\s\S]{0,160}CLIENT_SESSION_REQUIRED[\s\S]{0,60}status: 401/,
  "Payment creation needs the member's own sign-in"
)
assert.match(
  createPaymentIntentSource,
  /const client = await db\.client\.findFirst\(\{\n\s+where: \{\n\s+id: decoded\.clientId,/,
  "Payment creation only ever uses the signed-in member"
)
assert.match(
  createPaymentIntentSource,
  /client\.email\.trim\(\)\.toLowerCase\(\) !== clientEmail\.trim\(\)\.toLowerCase\(\)[\s\S]{0,260}CLIENT_IDENTITY_CHANGED/,
  "Authenticated payment creation must stop if browser state belongs to another client"
)
assert.ok(!createPaymentIntentSource.includes("db.client.create("), "Payment creation never creates a member")

const recoveredPaymentIndex = confirmPaymentSource.indexOf("payment = intentPayment")
const confirmationIdentityGuardIndex = confirmPaymentSource.indexOf(
  "decoded.clientId !== payment.clientId"
)
assert.ok(recoveredPaymentIndex >= 0, "Confirmation should retain stale payment-ID recovery")
assert.ok(
  confirmationIdentityGuardIndex > recoveredPaymentIndex,
  "Confirmation must verify the authenticated client after resolving the exact PaymentIntent record"
)
assert.match(
  confirmPaymentSource,
  /decoded\.clientId !== payment\.clientId[\s\S]{0,260}CLIENT_IDENTITY_CHANGED/,
  "Authenticated confirmation must not create a booking for another client's payment"
)

console.log("Client member login isolation logic passed.")
