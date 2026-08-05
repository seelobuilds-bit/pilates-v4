import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const page = readFileSync(
  join(process.cwd(), "src/app/(dashboard)/studio/settings/payment-providers/page.tsx"),
  "utf8"
)
const settings = readFileSync(
  join(process.cwd(), "src/app/(dashboard)/studio/settings/page.tsx"),
  "utf8"
)
const routesApi = readFileSync(
  join(process.cwd(), "src/app/api/studio/payment-providers/routes/route.ts"),
  "utf8"
)

for (const provider of [
  "STRIPE", "RYFT", "REVOLUT", "MOLLIE", "SQUARE", "PAYPAL_BRAINTREE",
  "CHECKOUT_COM", "ADYEN", "WORLDPAY", "SUMUP",
]) {
  assert.match(page, new RegExp(`\\b${provider}\\b`))
}
assert.match(
  page,
  /PAYPAL_BRAINTREE: \[\{ scheme: "KEY_PAIR", fields: \["publicKey", "privateKey"\] \}\]/
)
assert.doesNotMatch(
  page,
  /PAYPAL_BRAINTREE: \[[^\n]*OAUTH2/,
  "Braintree OAuth must not be offered while webhook verification requires the key pair"
)
assert.match(page, /Braintree OAuth cannot verify webhooks safely/)
for (const provider of [
  "STRIPE", "RYFT", "REVOLUT", "SQUARE", "CHECKOUT_COM", "ADYEN",
]) {
  assert.match(
    page,
    new RegExp(`${provider}: \\[\\{[\\s\\S]{0,260}webhookSecret`),
    `${provider} setup must collect the webhook signing secret its adapter requires`
  )
}
assert.match(page, /field\.toLowerCase\(\)\.includes\("secret"\)/)
assert.match(page, /optional for initial add/)
assert.match(page, /required to finish webhook setup/)
assert.match(page, /\.filter\(\(\[, value\]\) => value\.length > 0\)/)
assert.match(page, /Two-step webhook setup/)
assert.match(page, /use Rotate credentials to add the generated webhook secret/)
assert.match(page, /webhook is only marked verified after Current accepts a valid event/i)
assert.match(
  page,
  /Webhook \{webhookCapability\.status === "AVAILABLE" \? "verified"/,
  "connected accounts must show whether their own webhook is verified or still pending"
)
assert.match(
  page,
  /accessTokenExpiresAt[\s\S]*refreshToken[\s\S]*refreshTokenExpiresAt/,
  "OAuth account setup must allow the studio to record token expiry and rotation material"
)
assert.match(
  page,
  /OAuth token[\s\S]*expired[\s\S]*expires soon/,
  "studio owners must see expiring OAuth credentials before payments stop"
)
assert.match(page, /\/api\/studio\/payment-providers\/accounts/)
assert.match(page, /\/rotate/)
assert.match(page, /\/revalidate/)
assert.match(page, /\/transition/)
assert.match(page, /MARK ACCOUNT LOST/)
assert.match(page, /STOP NEW PAYMENTS/)
assert.match(
  page,
  /In-flight payments:[\s\S]*Unknown payments:[\s\S]*Provider-managed subscriptions:[\s\S]*Safety warnings:/,
  "the destructive confirmation must show pinned and unresolved liabilities from the preview"
)
assert.match(page, /\/webhook/)
assert.match(page, /\/api\/studio\/payment-providers\/routes/)
assert.match(page, /locationId: routeLocationId === "GLOBAL" \? null/)
assert.match(page, /requiredCapabilities: PURPOSE_CAPABILITIES/)
assert.match(
  page,
  /routesData\.runtimeEnvironment === "LIVE" \|\| routesData\.runtimeEnvironment === "SANDBOX"/,
  "the settings page must validate the runtime payment environment returned by the route API"
)
assert.match(
  page,
  /const routableAccounts = loadedAccounts\.filter\([\s\S]{0,220}account\.status === "ACTIVE"[\s\S]{0,100}account\.environment === loadedRuntimeEnvironment[\s\S]{0,100}accountHasClientRoutableCredential\(account\)/,
  "automatic route-account selection must exclude restricted, wrong-environment, and provider-incompatible credentials"
)
assert.match(
  page,
  /account\.status === "ACTIVE"\s*&&\s*account\.environment === runtimeEnvironment[\s\S]{0,100}accountHasClientRoutableCredential\(account\)/,
  "the route picker must list only active, runtime-matching accounts with a supported credential type"
)
assert.match(
  page,
  /function accountHasClientRoutableCredential\(account: Account\)[\s\S]{0,320}activeCredentials\.length === 1[\s\S]{0,160}AUTH\[account\.provider\]\.some/,
  "client routing must require exactly one active credential allowed by that provider's UI policy"
)
assert.match(
  page,
  /!accountHasClientRoutableCredential\(selectedRouteAccount\)/,
  "a stale unsupported selection must be refused before the activation request"
)
assert.match(
  page,
  /selectedRouteAccount\.status !== "ACTIVE" \|\| selectedRouteAccount\.environment !== runtimeEnvironment/,
  "route activation must fail closed client-side if a stale selection is restricted or belongs to another environment"
)
assert.match(
  page,
  /environment: runtimeEnvironment/,
  "route activation must send the confirmed server payment environment"
)
assert.match(page, /This server is in/)
assert.match(page, /Only matching accounts can be used for new routes/)
assert.doesNotMatch(page, /All \/ no location/)
assert.match(page, /Studio-level \/ transactions without a location/)
assert.match(page, /cards are never copied between processors/i)
assert.match(
  page,
  /External processor-managed subscriptions blocking this switch:/,
  "the location-switch preview must count external schedules as blockers"
)
assert.match(
  page,
  /This entire location switch is blocked until these items are resolved:/,
  "the owner must be told that provider-managed schedules block the whole location switch"
)
assert.match(
  page,
  /audit every such schedule and migrate it or confirm its cancellation first/i,
  "the settings warning must explain how an external schedule blocker is cleared"
)
assert.doesNotMatch(
  page,
  /Provider-managed subscriptions left on old account:/,
  "the UI must not claim an external schedule can be safely left behind during a location switch"
)
assert.match(
  routesApi,
  /\{ routes, runtimeEnvironment: paymentProviderRuntimeEnvironment\(\) \}/,
  "the route-list API must tell the settings page which server payment environment is active"
)
assert.match(
  routesApi,
  /assertPaymentRouteRuntimeEnvironment\(\{[\s\S]{0,180}requested: environment,[\s\S]{0,120}runtime: paymentProviderRuntimeEnvironment\(\)/,
  "the route API must independently reject cross-environment activation even if the browser check is bypassed"
)
assert.match(settings, /\/studio\/settings\/payment-providers/)

console.log("payment provider settings UI logic passed")
