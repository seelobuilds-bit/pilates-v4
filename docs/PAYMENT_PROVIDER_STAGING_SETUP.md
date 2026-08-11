# Exact staging setup for provider-payment testing

This is the hand-off checklist for testing the provider-agnostic payment branch.
It is intentionally staging-only. It does not authorize any production change,
any change to `main`, or any database access.

## What is in the connection catalog

New studio connections are limited to:

- Stripe
- Revolut Merchant
- Mollie
- Square
- direct PayPal
- SumUp

Ryft, Braintree, Checkout.com, Adyen and Worldpay cannot be newly connected or
routed. Their old enum names remain only so historical rows and reports can be
read safely.

Remove their old server and `NEXT_PUBLIC_*` credentials from the branch's
Preview environment before certification. The safety preflight refuses any
non-empty environment variable whose provider prefix is Ryft, Braintree,
Checkout.com, Adyen or Worldpay. Do not delete a shared Preview value until you
have confirmed no other preview branch still depends on it; replace shared
configuration with branch-scoped Preview values first. Production remains out
of scope.

Every connected merchant account belongs to the studio. CURRENT does not use a
platform merchant account and does not silently fall back to one.

## Important limitations before setup

Do not treat mocked tests as processor certification. Each sandbox account must
still pass real checkout, webhook, refund and recurring-payment tests.

There are two provider-approval gates:

- Direct PayPal card vaulting needs PayPal Expanded Checkout/advanced-card and
  vaulting approval on the studio's REST app.
- SumUp must manually enable saved-card tokenisation and merchant-initiated
  recurring payments for the exact merchant, even when the direct merchant API
  key can already take ordinary payments. Its `payments` and
  `payment_instruments` OAuth scopes are separately approval-gated. OAuth
  client-credentials tokens remain unsuitable because they do not represent
  the merchant user required for merchant-specific reads.

Current staging status (10 August 2026): SumUp merchant `MKG8NFBK` authenticates,
creates and cancels ordinary embedded Sandbox checkouts, and remains deliberately
blocked from complete location routing because saved-card setup plus a later
off-session charge have not been certified. SumUp support escalated Sandbox 3DS,
tokenisation and wallet enablement to its development team under case `94125354`.
Do not set `recurringPaymentsCertified` while that case is pending; wait for the
approval, then run the setup/token/off-session/refund sequence in `sumup.md`.

Current staging status (10 August 2026): direct PayPal renders its PayPal wallet,
Apple Pay, Google Pay and advanced card fields against the same locked order.
Mollie's guarded handoff renders hosted Apple Pay, Google Pay and card against
the same locked amount, but Mollie explicitly disables Express Checkout
completion in test mode. These are presentation checks, not live-wallet
transaction certification.

Square can use the studio application's simple personal/Sandbox access token,
which does not need an OAuth refresh flow. If a studio instead supplies an
expiring Square OAuth token, CURRENT refreshes it five minutes before expiry.
SumUp accepts either a non-expiring studio-owned merchant API key or the
expiring merchant-user OAuth flow. OAuth refresh uses that studio application's
refresh token, client ID and client secret. A durable lease prevents two server
instances from refreshing the same token at once; refresh-token rotation is
persisted in the encrypted credential Vault. An invalid or revoked grant
expires the credential, restricts new payments and requires the studio to
authorise that account again rather than retrying indefinitely.

Initial recurring acquisition is one hosted purchase for Stripe and Mollie.
Square, Revolut, PayPal and SumUp use a deliberate two-step journey: the first
payment settles the booking/credits, renewal stays off, and the customer is sent
to their account to complete a separate secure saved-method setup. Only exact
provider verification of that setup activates later renewals. Test both journeys
for memberships and auto-renew packs before certifying a provider.

CURRENT owns renewal scheduling. Do not create a `PROVIDER_SUBSCRIPTION` route:
none of the six adapters uses a processor-managed subscription schedule.

New Stripe and Mollie connections accept their studio-owned API keys only.
Their credential Vault still understands historical OAuth envelopes so pinned
old work can fail safely, but the add-account screen does not accept a new
expiring OAuth token without a complete automatic refresh implementation.
Square and SumUp are the only retained onboarding paths that currently support
refreshable OAuth material; both also accept their documented studio-owned
sandbox credential option.

SumUp checkout creation is recovered by its unique `checkout_reference`, so a
retry reuses the original checkout instead of creating another payment. SumUp
does not provide a refund idempotency key. CURRENT therefore refuses to send a
second same-amount refund when the transaction already contains a matching
refund event; an owner must reconcile that case before continuing. This is an
intentional duplicate-refund safety limit, not an instruction to retry manually.

## Part 1 — prepare the staging branch and URL

1. Keep the application on `codex/provider-agnostic-payments`.
2. Create or confirm one stable HTTPS Vercel Preview/Staging URL for this branch.
   The same hostname must survive redeploys because the providers will register
   account-specific webhook URLs beneath it.
   Provider webhook requests must be able to reach that hostname without a
   Vercel login page or interactive deployment-protection challenge. Keep the
   studio pages authenticated inside CURRENT, but configure the staging host or
   an approved Vercel protection bypass so machine-to-machine webhook POSTs
   reach CURRENT's signature-verifying webhook route.
3. Apply every variable below to the Preview/Staging environment for this
   branch only. Do not add or change a Production value.
4. Keep all database and charging switches off for now.

Use these values, replacing only the staging hostname and secrets:

```dotenv
PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT="SANDBOX"
PAYMENT_LIVE_PROVIDER_ALLOWLIST=""
PAYMENT_PROVIDER_HOSTED_ORIGINS_JSON="{}"
PAYMENT_PROVIDER_STAGING_BRANCH="codex/provider-agnostic-payments"

PAYMENT_CHECKOUT_BASE_URL="https://YOUR-STABLE-STAGING-HOST"
PAYMENT_PROVIDER_WEBHOOK_BASE_URL="https://YOUR-STABLE-STAGING-HOST"
PAYMENT_CHECKOUT_ACCESS_SECRET="A-NEW-RANDOM-SECRET-OF-AT-LEAST-32-CHARACTERS"
PROVIDER_SETUP_RECOVERY_MAX_CANONICAL_READS_PER_RUN="3"

PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED="false"
PAYMENT_PROVIDER_CREDENTIAL_VAULT_ENABLED="false"
PAYMENT_PROVIDER_SENSITIVE_SQL_LOGGING_REVIEWED="false"

INTERNAL_REBILLING_ENABLED="false"
INTERNAL_REBILLING_ALLOWED_STUDIOS=""
INTERNAL_REBILLING_ALLOW_ALL_STUDIOS="false"
INTERNAL_REBILLING_INITIAL_DUE_WINDOW_HOURS="24"
INTERNAL_REBILLING_MAX_PROVIDER_CALLS_PER_RUN="5"
INTERNAL_REBILLING_MAX_AMOUNT_MINOR="25000"
```

Keep the existing `INTERNAL_REBILLING_DISABLED_STUDIOS` value. Do not remove a
studio from it during initial testing. Keep existing strong, staging-only
`CRON_SECRET` and `AUTOMATION_WORKER_SECRET` values; create them if absent.

The same branch-scoped Preview environment must also expose unambiguous staging
database aliases for the local safety comparison:

- `DATABASE_URL` and `SUPABASE_STAGING_DATABASE_URL` must identify the same
  staging pooled PostgreSQL connection;
- `DIRECT_URL` and `SUPABASE_STAGING_DIRECT_URL` must identify the same staging
  direct PostgreSQL connection;
- `SUPABASE_URL` must name the project identified by the staging direct URL;
- if `NEXT_PUBLIC_SUPABASE_URL` exists, it must name that same staging project;
- if `SUPABASE_PROD_DATABASE_URL` or `SUPABASE_PROD_DIRECT_URL` exists in
  Preview, neither may identify the same connection as the application URL.

This setup step does not authorize connecting to either database. Do not copy a
database value into chat. In Vercel, copy the already-approved staging values
between these branch-scoped Preview names only after independently confirming
their project identity. Never copy from a Production-scoped variable.

After the Preview/Staging variables are present in the environment used by this
branch, pull that branch's Preview variables into a temporary owner-only file
outside the repository and run the preflight against it:

```bash
vercel env pull /tmp/current-payment-preview.env --environment=preview --git-branch=codex/provider-agnostic-payments --yes
chmod 600 /tmp/current-payment-preview.env
pnpm payments:staging:preflight-safe -- --env-file=/tmp/current-payment-preview.env
```

Vercel's Preview pull must include its system metadata: `VERCEL_ENV=preview`,
`VERCEL_TARGET_ENV=preview` and `VERCEL_PROJECT_PRODUCTION_URL`. Vercel does not
put `VERCEL_GIT_COMMIT_REF` into this local Preview export, so the separately
defined `PAYMENT_PROVIDER_STAGING_BRANCH` value is the branch-scoped marker.
Add that marker only to this branch's Preview environment, not to Production or
unscoped Preview. The checker uses this metadata to prove the file is for
Preview, is for this exact branch, and does not point checkout or webhooks at
the production hostname. If Vercel's system values are absent, do not add them
by hand just to make the check pass; first confirm the project link and the
Vercel Preview pull are correct.

The environment file path must be absolute, outside the repository and readable
only by its owner. The command rejects relative paths, repository files, loose
permissions, unknown arguments and files larger than 1 MiB. It checks the
branch, public staging URLs, keyring shape, kill switches and charging caps. It
also compares `DATABASE_URL` and `DIRECT_URL` with the named
`SUPABASE_STAGING_*` connections, rejects a match with either named production
connection, and proves `SUPABASE_URL` (plus `NEXT_PUBLIC_SUPABASE_URL` when
present) names the same staging Supabase project. Those are local string
comparisons only: the checker does not connect to, query or change a database
or payment provider. It prints only pass/fail messages; it does not print the
file path, a hostname or any secret value. Do not continue if any line says
`FAIL`.

After the check, delete `/tmp/current-payment-preview.env`. Pull a fresh copy
whenever a Preview value changes; never reuse it for Development or Production.

Generate the staging credential-envelope keyring locally with:

```bash
node -e 'const c=require("node:crypto"); console.log(JSON.stringify({activeKeyId:"staging_v1",keys:{staging_v1:c.randomBytes(32).toString("base64")}}))'
```

Save that command's complete JSON output as the secret Preview/Staging value of
`PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING`. Never paste its output into
chat, a ticket, a document, source control or a studio-visible setting.

The existing Stripe staging keys in Vercel may belong to the correct test
account, but the new layer does not read provider merchant credentials from
global environment variables. The studio owner must later enter the same test
account's credentials once through the secure payment-provider settings page.
Ryft credentials are no longer used.

Stop here until explicit staging-database permission is given. Do not enable
the three payment-infrastructure/vault flags and do not try to add an account
before the additive staging schema and Vault permissions have been verified.

## Part 2 — create the six sandbox/test accounts

Prepare the items below privately. Do not send any secret, access token,
refresh token, webhook secret, client secret or card number through chat.

### Stripe

Use one Stripe test/sandbox account owned by the studio.

Prepare:

- the exact account ID beginning `acct_`;
- the test secret key beginning `sk_test_`;
- the matching test publishable key beginning `pk_test_`.

Later, in `/studio/settings/payment-providers`, choose Stripe and Sandbox, then
enter:

- Processor merchant/account ID: the `acct_` ID;
- Credential type: API key;
- Secret key: the `sk_test_` key;
- Publishable key: the matching `pk_test_` key;
- Webhook secret: leave blank on the initial add.

After CURRENT adds the account, copy its generated webhook URL. In Stripe
Workbench, create an Account event destination for that URL, not a Connect
destination. For the certification run it is safest to select all events; at a
minimum include Checkout Session, Payment Intent, Setup Intent, refund and
charge-dispute lifecycle events. Reveal the new signing secret beginning
`whsec_`, choose Rotate credentials in CURRENT, and re-enter the Stripe secret
key plus that webhook secret.

A signed Stripe event does not unlock routing by itself. CURRENT must also be
able to retrieve that event's exact resource with this studio account's test
key. This catches a webhook signing secret copied from another Stripe account.
Unrelated signed events may be retained for audit but do not make the webhook
capability ready.

If a Stripe refund-create response is lost, CURRENT does not send the refund
again. It first proves the original PaymentIntent is visible to the pinned
studio account, then pages through only that PaymentIntent's refunds and accepts
one only when its stored Current refund-attempt or idempotency metadata matches.

Reference: https://docs.stripe.com/webhooks

### Revolut Merchant

Use a studio-owned Revolut Merchant sandbox account and its Sandbox Secret API
key. Do not use a Revolut Business API token: this adapter uses the Merchant
API.

Prepare:

- the Sandbox Secret API key;
- the exact merchant/account reference shown in the studio's Revolut account;
- access to create a Merchant API webhook.

Later choose Revolut Merchant and Sandbox, then enter:

- Processor merchant/account ID: the owner-confirmed Revolut merchant reference;
- Credential type: API key;
- API key: the Sandbox Secret API key;
- Webhook secret: leave blank on the initial add.

CURRENT can prove that the key can call the Merchant API, but Revolut's account
check does not return the legal merchant identity. The owner must separately
confirm that this key belongs to the merchant reference entered above.

Copy CURRENT's generated webhook URL and create a Merchant API webhook with:

- `ORDER_COMPLETED`
- `ORDER_AUTHORISED`
- `ORDER_CANCELLED`
- `ORDER_FAILED`
- `ORDER_PAYMENT_AUTHENTICATION_CHALLENGED`
- `ORDER_PAYMENT_AUTHENTICATED`
- `ORDER_PAYMENT_DECLINED`
- `ORDER_PAYMENT_FAILED`
- `DISPUTE_ACTION_REQUIRED`
- `DISPUTE_UNDER_REVIEW`
- `DISPUTE_WON`
- `DISPUTE_LOST`

Retrieve the webhook's signing secret, choose Rotate credentials in CURRENT,
and re-enter the API key plus the signing secret.

For each refund, CURRENT sends its immutable refund-attempt ID as Revolut's
`merchant_order_data.reference`. Revolut returns that reference in callbacks
and allows an exact filtered order lookup. CURRENT also retrieves the canonical
refund order before accepting a signed lifecycle event. This resolves a lost
refund response without sending the refund a second time.

References:

- https://developer.revolut.com/docs/guides/merchant/monitor-and-observe/webhooks/using-webhooks
- https://developer.revolut.com/docs/guides/merchant/optimise-checkout/save-payment-methods/subscription-management
- https://developer.revolut.com/docs/guides/merchant/operations/refunds
- https://developer.revolut.com/docs/api/merchant/2026-04-20

### Mollie

Use one verified Mollie payment profile owned by the studio.

Prepare:

- the exact profile ID beginning `pfl_`;
- that profile's Test API key beginning `test_`.

Later choose Mollie and Sandbox, then enter:

- Processor merchant/account ID: the `pfl_` profile ID;
- Credential type: API key;
- API key: the `test_` key.

No separate signing secret is entered. CURRENT sends its exact account-specific
webhook URL with every payment and authenticates a notification by retrieving
the referenced payment with the studio's own Mollie credential. Complete a
Mollie test checkout so the endpoint can receive and verify a real event.

For refund recovery, CURRENT first proves the exact parent payment belongs to
this profile, then reads only that payment's refund collection. Mollie's stored
refund metadata carries CURRENT's immutable refund-attempt ID, so a timeout
after a possible refund write is resolved without sending the refund again.

References:

- https://docs.mollie.com/reference/testing
- https://docs.mollie.com/reference/webhooks
- https://docs.mollie.com/reference/mandates-api
- https://docs.mollie.com/reference/create-refund
- https://docs.mollie.com/reference/list-refunds

### Square

Use a Square sandbox seller and one Square developer application owned by the
studio. The easiest staging setup is the application's Sandbox access token.
It is a full-access token for that studio's own Sandbox account and does not
expire like an OAuth seller token. The access token and browser Application ID
must come from the same application.

Prepare:

- the exact Square Location ID that will receive the payment;
- the sandbox Application ID, normally beginning `sandbox-sq0idb-`;
- the Sandbox access token copied from that application's Credentials page;
- access to create a webhook subscription and copy its Signature Key.

The token needs the equivalent of these permissions:

- `PAYMENTS_READ`
- `PAYMENTS_WRITE`
- `CUSTOMERS_READ`
- `CUSTOMERS_WRITE`

The staging member used for saved-card testing needs a real name and email in
CURRENT. Those values are sent to Square's SCA-aware tokenization as buyer
identity data; card details remain inside Square's secure browser fields.

Later choose Square and Sandbox, then enter:

- Processor merchant/account ID: the Location ID;
- Credential type: OAuth 2 (the secure access-token credential envelope; no
  OAuth exchange is required for the simple Sandbox token);
- Access token: the sandbox access token;
- Access token expiry, Client ID, Client Secret, Refresh token and Refresh token
  expiry: leave all blank for the simple Sandbox access token;
- Application ID: the matching sandbox Application ID;
- Webhook secret: leave blank on the initial add.

If the studio deliberately uses an expiring Square OAuth code-flow token
instead, enter all of these together: the returned access token, exact
`expires_at` ISO timestamp, Application ID as Client ID, Application Secret as
Client Secret, and refresh token. Enter `refresh_token_expires_at` only if
Square returned it. Partial OAuth refresh details are rejected because they
would allow the account to stop charging silently after token expiry. CURRENT
refreshes a complete Square OAuth credential five minutes before expiry.

Copy CURRENT's generated webhook URL. Create a webhook subscription on that
same Square application for:

- `payment.created`
- `payment.updated`
- `refund.created`
- `refund.updated`
- `dispute.created`
- `dispute.state.updated`

Copy the subscription Signature Key, choose Rotate credentials in CURRENT, and
re-enter the access token plus the Signature Key. The notification URL used to
compute Square's signature must be byte-for-byte identical to CURRENT's URL.

CURRENT writes its immutable refund-attempt ID into the start of Square's
returned refund reason. If a refund response is lost, CURRENT reads the original
payment's own `refund_ids`, retrieves those refunds, and matches that exact
attempt marker. The marker is also returned by Square's signed refund webhook;
the human reason remains available without the internal marker.

References:

- https://developer.squareup.com/docs/build-basics/access-tokens
- https://developer.squareup.com/reference/square/o-auth/obtain-token
- https://developer.squareup.com/docs/oauth-api/square-permissions
- https://developer.squareup.com/docs/cards-api/overview
- https://developer.squareup.com/docs/webhooks/step3validate
- https://developer.squareup.com/reference/square/payments-api/refund-payment
- https://developer.squareup.com/docs/refunds-api/retrieve-refunds

### direct PayPal

Use a PayPal Developer sandbox Business account and one REST app owned by the
studio. A separate sandbox Personal account is needed as the test buyer.

Prepare:

- the REST app Client ID;
- the matching Client Secret;
- approval for Expanded Checkout/advanced card fields and vaulting if saved
  cards and renewals are to be tested;
- Transaction Search access on the merchant's own REST app, including the
  `https://uri.paypal.com/services/reporting/search/read` OAuth scope.

Later choose PayPal and Sandbox, then enter:

- Processor merchant/account ID: the Client ID exactly;
- Credential type: key pair;
- Client ID: the same Client ID;
- Client Secret: its matching secret;
- Webhook ID: leave blank on the initial add.

Copy CURRENT's generated webhook URL. Add it under Webhooks on that exact REST
app. Using all events for the first sandbox certification avoids an accidental
omission; at a minimum include Checkout Order, Payment Capture, Payment Token
Vault and Customer Dispute events. Copy the Webhook ID, choose Rotate
credentials in CURRENT, and re-enter Client ID, Client Secret and Webhook ID.

PayPal sends events only for the REST app on which the webhook is registered.
A webhook on another app in the same PayPal account will not work. Transaction
Search can lag completed activity by up to three hours, so immediate checkout
confirmation uses the exact Orders endpoint and the broad feed is tested later.
CURRENT requests `SCA_WHEN_REQUIRED` for a new vaulted card and accepts the
result only when PayPal's canonical setup-token read reports the card as
`VERIFIED`.

If the member closes the browser after PayPal approves the card, CURRENT's
bounded setup-recovery worker can use that exact immutable setup-token ID to
repeat PayPal's idempotent token-finalisation call. It still performs the
canonical `APPROVED`, customer and `VERIFIED` checks first; no other provider is
allowed to turn a background read into a setup write unless its adapter makes
the same explicit guarantee.

PayPal checkout orders also need a separate capture after the buyer approves
them. If the buyer closes the browser before returning to CURRENT, the signed
`CHECKOUT.ORDER.APPROVED` webhook retrieves that exact order using the
credential version pinned to the original payment. CURRENT verifies the studio
account, amount, currency and immutable order/payment reference before capture,
uses an idempotent capture key, and verifies the completed result again before
granting a booking, credits or membership access. The normal signed completion
URL provides the same recovery, so a repeated return and a repeated webhook
cannot legitimately create a second capture or entitlement. The `ON_SESSION`
route cannot be activated until this account's webhook has been verified.

Refund requests include Current's immutable refund-attempt ID in PayPal's
merchant `custom_id` and its idempotency key in `invoice_id`. Signed completed,
pending and failed refund webhooks carry those references back. This lets
CURRENT recover the exact refund when PayPal created it but the API response was
lost, without sending a second refund request. If the webhook is also delayed
or lost, the read-only Transaction Search fallback requires both Current
references and the exact original capture reference before accepting the
reported refund. PayPal says this reporting feed can lag by up to three hours,
so this fallback remains pending and retries reads only; it never repeats the
refund write.

References:

- https://developer.paypal.com/api/rest/webhooks/rest/
- https://developer.paypal.com/docs/api/transaction-search/v1/
- https://developer.paypal.com/docs/checkout/save-payment-methods/
- https://developer.paypal.com/docs/checkout/standard/customize/save-payment-methods-for-recurring-payments/

### SumUp

SumUp supports a direct studio-owned merchant API key, which is the simplest
connection and does not require OAuth scope approval. Delegated OAuth remains
available for studios that prefer it, but its full feature scopes require
SumUp's manual approval.

Prepare:

- a completed SumUp sandbox merchant account;
- the exact merchant code;
- a merchant API key created while that sandbox merchant is selected in the
  SumUp dashboard.

Later choose SumUp and Sandbox, then enter:

- Processor merchant/account ID: the exact merchant code;
- Credential type: API key;
- API key: the sandbox merchant's API key.

CURRENT sends the API key only to the server, encrypts it in the configured
credential Vault and never returns it to the browser.

Leave **SumUp recurring payments are approved and certified** unticked at first.
CURRENT will expose only the capabilities actually proved for that account:
ordinary embedded/hosted card payments, refunds, reconciliation and webhooks.
It will not offer that account as a complete location route, and therefore will
not sell a membership that cannot renew.

After SumUp support confirms saved-card tokenisation and merchant-initiated
recurring payments for the exact merchant, complete one real sandbox
`SETUP_RECURRING_PAYMENT`, retrieve its reusable payment instrument, perform one
off-session renewal charge, refund it and verify the webhook. Only then rotate
the account in CURRENT, tick **SumUp recurring payments are approved and
certified**, and revalidate it. This is a server-side per-account switch; it
does not require an app release. If approval is later lost, untick it and
revalidate immediately.

For the alternative OAuth route, also prepare:

- a registered OAuth application;
- approval for the `payments` and `payment_instruments` scopes;
- an authorization-code merchant-user token with at least
  `transactions.history`, `payments` and `payment_instruments`;
- the OAuth application's exact client ID and client secret;
- its refresh token and exact access-token expiry time.

Do not use the OAuth client-credentials flow. SumUp says that token cannot read
the merchant-specific information required by the refund flow.

Generate the authorization-code token immediately before testing. Then enter:

- Processor merchant/account ID: the exact merchant code;
- Credential type: OAuth 2;
- Access token: the merchant-user access token;
- Access token expiry: the exact ISO-8601 timestamp calculated from `expires_in`;
- Client ID: the client ID that issued these tokens;
- Client Secret: the matching current client secret;
- Refresh token: the returned refresh token;
- Token type: `Bearer`.

There is no signing secret. CURRENT places its exact webhook URL in each SumUp
checkout and authenticates the notification by retrieving that checkout using
the studio's token. A real test checkout must arrive before webhook readiness
becomes verified.

For the refund-timeout test, do not press Refund again. Let CURRENT reconcile
the returned transaction events. If a same-amount refund is already present,
the adapter stops for manual review because SumUp cannot bind the local refund
idempotency key to its refund API request.

References:

- https://developer.sumup.com/tools/authorization/oauth/
- https://developer.sumup.com/online-payments/guides/refund
- https://developer.sumup.com/online-payments/guides/tokenization-with-payment-sdk
- https://developer.sumup.com/online-payments/webhooks

## Part 3 — the later staging-database step

This part is deliberately not authorized yet.

After the owner explicitly says staging-database work may begin, CURRENT's
engineer must:

1. verify the exact target is staging and production URLs are not in the command;
2. back up staging and prove the backup can be read;
3. confirm any retired-provider rows remain history-only before applying the
   provider migration; do not create new accounts or routes for them;
4. run the no-database SQL safety tests;
5. apply the additive provider-payment SQL to staging only;
6. verify schema parity, all payment-table RLS policies and public-role grants;
7. review application, Prisma, proxy/pooler and PostgreSQL logs to prove Vault
   bind values are not logged;
8. set `PAYMENT_PROVIDER_SENSITIVE_SQL_LOGGING_REVIEWED=true` and
   `PAYMENT_PROVIDER_CREDENTIAL_VAULT_ENABLED=true` in this branch's staging
   environment;
9. deploy and verify account creation/rotation in the dedicated staging Vault;
10. only then set `PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED=true` for the branch
    and confirm the provider webhook worker is healthy.

Keep all recurring-charge variables off. Enabling provider infrastructure does
not authorize renewal charging.

## Part 4 — route each account to a location

For each location, currency and provider account being tested, create these
three routes to the same account:

- `ON_SESSION` — customer checkout;
- `SAVED_METHOD_SETUP` — save or replace payment details;
- `OFF_SESSION` — CURRENT-scheduled renewals.

CURRENT will refuse those routes until the account has verified the entire
required lifecycle. Customer checkout and renewal routes require full and
partial refunds, signed or canonically authenticated webhooks, and payment
reconciliation in addition to charging. Saved-method setup also requires a
verified webhook, so an account cannot collect recurring authority before its
lifecycle events can be trusted.

Do not activate `PROVIDER_SUBSCRIPTION` or `CARD_PRESENT`.

Only one route version is active for the same location, currency, purpose and
environment. To test several processors, either use a separate staging test
location for each processor or switch the three route purposes together. Never
route the initial payment to one provider account and the renewal to another.

A studio-level route is only for transactions that genuinely have no location.
Do not use a global route to hide a missing booking-location route.

## Part 5 — information to send back to the engineer

Send only this non-secret checklist:

```text
Stable staging URL:
Staging studio subdomain:
Owner is signed into the staging browser: yes/no
Test locations and currencies:

Stripe sandbox account ready: yes/no
Revolut Merchant sandbox account ready: yes/no
Mollie test profile ready: yes/no
Square sandbox app and seller ready: yes/no
Square setup type: simple Sandbox access token / expiring OAuth token
PayPal sandbox REST app ready: yes/no
PayPal advanced-card/vault eligibility confirmed: yes/no
SumUp sandbox OAuth app ready: yes/no
SumUp payments/payment_instruments scopes approved: yes/no

Preview/Staging environment variables added: yes/no
Permission to inspect and change the staging database: not granted / granted
```

Do not send provider credentials or a login password. Sign into the staging
owner session yourself, then let the engineer use that session for the test.

## Part 6 — end-to-end certification matrix

For each provider and routed location, collect evidence for:

1. Credential ownership and account identity
   - right merchant/location/profile is accepted;
   - a credential from another account is rejected;
   - expired/revoked credentials fail closed;
   - no credential appears in an API response, page source or logs.
2. Checkout
   - ordinary success;
   - customer cancel;
   - card decline;
   - 3-D Secure/customer action;
   - delayed success/failure;
   - browser closed before return;
   - repeated return and repeated webhook do not duplicate anything.
3. Bookings and credits
   - a paid booking is created once;
   - a class pack grants the exact number of credits once;
   - replay never grants a second pack;
   - full refund removes only unused refunded entitlement;
   - unsafe arbitrary partial pack/membership refunds stop for manual review;
   - booking-allocation partial refunds affect the exact funded booking only.
4. Saved payment methods and renewals
   - setup and exact confirmation;
   - replacement supersedes the old authority;
   - old provider methods cannot be used after a provider switch;
   - one controlled renewal succeeds once;
   - soft decline follows only days 3, 5 and 7;
   - hard decline and customer action never blind-retry;
   - an explicit provider rejection with no payment resource enters the failed
     payment/dunning path rather than being stranded as unknown;
   - if Revolut, PayPal or SumUp creates an order/checkout but the final charge
     response is lost, CURRENT re-reads that exact resource before deciding;
   - an unknown provider outcome is reconciled, never charged again.
5. Refunds
   - full and partial refund;
   - webhook arriving before API response;
   - duplicate refund request;
   - provider timeout after possible write;
   - exact refund lookup resolves uncertainty without another refund write.
6. Location routing and switching
   - each booking location reaches its intended merchant account;
   - a route change affects new transactions without an app release;
   - in-flight payments and refunds stay on the old account;
   - credits remain in CURRENT;
   - saved cards are not copied across providers;
   - account-loss mode stops new payments and requires new customer authority.
7. Reporting and audit
   - cash payment and completed-refund dates are correct;
   - location/provider/account filters agree with processor evidence;
   - repeated webhooks are visible but financially idempotent;
   - unknown outcomes, dead letters and settlement-retry markers are visible.
8. Security and concurrency
   - cross-studio/account/location references are rejected;
   - webhook signature/resource verification fails on tampering;
   - two simultaneous browser returns settle once;
   - two worker runs cannot both charge the same cycle;
   - provider-call and amount caps stop a runaway test.

Stripe and Mollie also need the complete one-step initial-membership purchase
test. Square, Revolut and PayPal need the complete two-step test. SumUp needs
the same test only after its account-specific recurring approval gate has
passed: first payment succeeds, entitlement is issued, renewal stays off,
account setup opens, the exact method is verified, then renewal becomes active
at the safe boundary.

## The existing 60-plus subscriptions

Do not use them as test data and do not enable rebilling for their studios.
After separate read-only staging permission, produce a reconciliation report
first. Each row must be matched to its exact merchant account, provider customer,
saved method, subscription/mandate and most recent provider charge. Old missed
cycles must never become a bulk catch-up charge. Any later recovery plan needs
an explicit per-studio approval and a small, capped canary before one real
renewal is attempted.
