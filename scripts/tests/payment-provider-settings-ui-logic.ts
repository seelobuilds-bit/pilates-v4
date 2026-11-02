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
const payments = readFileSync(
  join(process.cwd(), "src/app/(dashboard)/studio/payments/page.tsx"),
  "utf8"
)
const legacyInfrastructure = readFileSync(
  join(process.cwd(), "src/lib/payments/legacy-studio-stripe-infrastructure.ts"),
  "utf8"
)
const routesApi = readFileSync(
  join(process.cwd(), "src/app/api/studio/payment-providers/routes/route.ts"),
  "utf8"
)

for (const provider of [
  "STRIPE", "REVOLUT", "MOLLIE", "SQUARE", "PAYPAL", "SUMUP",
]) {
  assert.match(page, new RegExp(`\\b${provider}\\b`))
}
assert.match(
  page,
  /PAYPAL: \[\{ scheme: "KEY_PAIR", fields: \["clientId", "clientSecret", "webhookId"\] \}\]/
)
assert.match(
  page,
  /SUMUP: \[\{ scheme: "API_KEY", fields: \["apiKey"\] \}, \{ scheme: "OAUTH2", fields: \["accessToken", "accessTokenExpiresAt", "clientId", "clientSecret", "refreshToken", "refreshTokenExpiresAt", "tokenType"\] \}\]/
)
assert.match(
  page,
  /SQUARE: \[\{ scheme: "OAUTH2", fields: \["accessToken", "accessTokenExpiresAt", "clientId", "clientSecret", "refreshToken", "refreshTokenExpiresAt", "tokenType", "webhookSecret"\] \}\]/
)
assert.match(page, /For a studio-owned SumUp account, enter the merchant&apos;s own API key/)
assert.match(page, /SumUp recurring payments are approved and certified/)
assert.match(page, /real sandbox card setup plus one off-session charge has passed/)
assert.match(page, /cleanPublic\.recurringPaymentsCertified = sumupRecurringCertified/)
assert.match(page, /complete location route until saved cards and an off-session charge are certified/)
assert.match(page, /const ONBOARDING_AUTH:[\s\S]*STRIPE: \[AUTH\.STRIPE\[0\]\][\s\S]*MOLLIE: \[AUTH\.MOLLIE\[0\]\]/)
assert.match(page, /\(editingAccountId \? AUTH : ONBOARDING_AUTH\)\[provider\]/)
for (const provider of ["RYFT", "PAYPAL_BRAINTREE", "CHECKOUT_COM", "ADYEN", "WORLDPAY"]) {
  assert.doesNotMatch(
    page,
    new RegExp(`${provider}: \\[\\{`),
    `${provider} must not be offered for a new connection`
  )
}
assert.match(page, /Retired processor/)
assert.match(page, /retained only so old transactions, refunds, and reports stay readable/)
for (const provider of [
  "STRIPE", "REVOLUT", "SQUARE",
]) {
  assert.match(
    page,
    new RegExp(`${provider}: \\[\\{[\\s\\S]{0,260}webhookSecret`),
    `${provider} setup must collect the webhook signing secret its adapter requires`
  )
}
assert.match(page, /SQUARE: \["applicationId", "merchantCountry"\]/)
assert.match(page, /REVOLUT: \["publicToken"\]/)
assert.match(page, /SUMUP: \["merchantCountry", "googlePayMerchantId", "googlePayMerchantName"\]/)
assert.match(page, /Merchant API public key as Public Token/)
assert.match(page, /Apple Pay and Google Pay only appear when SumUp returns them/)
assert.match(page, /field\.toLowerCase\(\)\.includes\("secret"\)/)
assert.match(page, /optional for initial add/)
assert.match(page, /required to finish webhook setup/)
assert.match(page, /\.filter\(\(\[, value\]\) => value\.length > 0\)/)
assert.match(page, /Two-step webhook setup/)
assert.match(page, /use Rotate credentials to add the generated webhook verification credential/)
assert.match(page, /webhook is only marked verified after Current accepts a valid event/i)
assert.match(
  page,
  /Webhook \{webhookCapability\.status === "AVAILABLE" \? "verified"/,
  "connected accounts must show whether their own webhook is verified or still pending"
)
assert.match(
  page,
  /accountSupportsAllPaymentFunctions\(account\)/,
  "the account picker must require checkout, card storage, and rebilling on the same account"
)
assert.match(
  page,
  /ON_SESSION: \["PAYMENTS", "HOSTED_CHECKOUT", "EMBEDDED_CHECKOUT", "FULL_REFUNDS", "PARTIAL_REFUNDS", "WEBHOOKS", "PAYMENT_RECONCILIATION"\]/,
  "customer checkout routes must require the complete payment, refund, webhook and reconciliation lifecycle"
)
assert.match(
  page,
  /SAVED_METHOD_SETUP: \["CUSTOMERS", "SAVED_PAYMENT_METHODS", "WEBHOOKS"\]/,
  "saved-method setup must not start before that account's lifecycle webhook is verified"
)
assert.match(
  page,
  /OFF_SESSION: \["PAYMENTS", "CUSTOMERS", "SAVED_PAYMENT_METHODS", "OFF_SESSION_PAYMENTS", "FULL_REFUNDS", "PARTIAL_REFUNDS", "WEBHOOKS", "PAYMENT_RECONCILIATION"\]/,
  "renewal routes must require the complete charge, refund and recovery capability set"
)
assert.match(
  page,
  /!\(accountSupportsAllPaymentFunctions\(selectedRouteAccount\) \|\|\s+accountSupportsOneOffPaymentsOnly\(selectedRouteAccount\)\)/,
  "a stale account without every required payment capability (or the one-off checkout set) must be refused"
)
assert.match(
  page,
  /function accountSupportsOneOffPaymentsOnly\(account: Account\) \{\n  return \(\n    !accountSupportsAllPaymentFunctions\(account\) &&\n    accountSupportsRoutePurpose\(account, "ON_SESSION"\)/,
  "one-off-only routing needs the complete customer checkout, refund and reconciliation set"
)
assert.match(
  page,
  /paymentFunctions: "ONE_OFF_ONLY"/,
  "an account that cannot save cards yet is routed for one-off payments only"
)
assert.doesNotMatch(
  page,
  /<SelectItem value="PROVIDER_SUBSCRIPTION">/,
  "processor-managed subscription routes must not be offered when no retained adapter supports them"
)
assert.doesNotMatch(
  page,
  /<SelectItem value="CARD_PRESENT">/,
  "card-present routes must not be offered when no retained adapter supports them"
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
assert.match(page, /applyToAllPaymentFunctions: true/)
assert.match(
  page,
  /ON_SESSION: \["PAYMENTS", "HOSTED_CHECKOUT", "EMBEDDED_CHECKOUT"/,
  "the route picker must not describe an account as ready when embedded card fields are unverified"
)
assert.match(page, /Those functions cannot be split across processors/)
assert.doesNotMatch(page, /<Label>Purpose<\/Label>/)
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
  /function accountHasClientRoutableCredential\(account: Account\)[\s\S]{0,320}activeCredentials\.length === 1[\s\S]{0,180}ONBOARDING_AUTH\[account\.provider as ProviderName\]\.some/,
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
assert.match(page, /An account that can&apos;t save cards yet can still take one-off payments/)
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
assert.match(routesApi, /activateStudioPaymentAccountRoutes/)
assert.match(routesApi, /body\?\.applyToAllPaymentFunctions !== true/)
assert.match(settings, /\/studio\/settings\/payment-providers/)
assert.doesNotMatch(settings, /Default Stripe Account/)
assert.doesNotMatch(settings, /Location Stripe Accounts/)
assert.match(payments, /\/api\/studio\/payment-providers\/charge/)
assert.match(payments, /\/api\/studio\/payment-providers\/reporting/)
assert.match(payments, /The old Stripe-only setup is disabled here/)
assert.doesNotMatch(payments, /@stripe\/react-connect-js/)
assert.doesNotMatch(payments, /ConnectBalances|ConnectPayments|ConnectPayouts/)
assert.doesNotMatch(payments, /Stripe connected|legacy Stripe route/)
assert.match(
  legacyInfrastructure,
  /PAYMENT_LEGACY_STUDIO_STRIPE_INFRASTRUCTURE_ENABLED !== "false"/,
  "legacy studio Stripe controls must be removable per environment without deleting historical records"
)

console.log("payment provider settings UI logic passed")
