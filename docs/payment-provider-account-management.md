# Studio-owned payment provider accounts

The provider-account API only manages merchant accounts owned directly by a studio. It never
creates a platform merchant account and never falls back to a Current-owned account.

## Owner API

All routes require an authenticated studio owner. They return `Cache-Control: no-store` and never
return a credential value or `credentialRef`.

- `GET /api/studio/payment-providers` lists the six-provider connection catalog, studio configuration state,
  certification state, and whether this server can validate an account for that provider.
- `GET /api/studio/payment-providers/accounts` lists the owner's studio accounts and redacted
  credential-version summaries.
- `POST /api/studio/payment-providers/accounts` validates and creates a studio-owned account.
- `POST /api/studio/payment-providers/accounts/:accountId/rotate` stores and verifies a replacement
  credential before atomically making the previous version historical.
- `POST /api/studio/payment-providers/accounts/:accountId/revalidate` refreshes account health and
  capabilities using the active credential.
- `DELETE /api/studio/payment-providers/accounts/:accountId` disables new use without deleting the
  account or credential-version history.
- `GET /api/studio/payment-providers/accounts/:accountId/revoke` previews permanent retirement,
  including every locally measurable blocker and the manual provider-dashboard checklist.
- `POST /api/studio/payment-providers/accounts/:accountId/revoke` permanently retires an account
  only after a planned switch, two locked zero-dependency checks, local webhook shutdown, and
  destruction of every credential version and webhook signing secret held by CURRENT. It never
  deletes the account, transaction history, saved-method lineage, or audit references.

The initial API-credential request shape is:

```json
{
  "provider": "STRIPE",
  "environment": "LIVE",
  "externalMerchantAccountId": "acct_studio_owned",
  "label": "Main studio account",
  "defaultCurrency": "EUR",
  "credential": {
    "authScheme": "API_KEY",
    "secrets": {
      "secretKey": "server-only provider secret"
    }
  },
  "publicConfig": {
    "publishableKey": "pk_live_public_identifier"
  }
}
```

For providers whose catalog entry supports OAuth, OAuth credentials may also include `refreshToken`, `tokenType`,
`accessTokenExpiresAt`, and `refreshTokenExpiresAt`. The access-token expiry is
stored with each credential version and is enforced before route activation,
before a booking screen advertises checkout, and again immediately before a
provider call. The owner screen warns when a token has expired or will expire
within seven days. SumUp OAuth credentials require the issuing client ID,
client secret, exact access-token expiry and refresh token; a studio-owned
SumUp merchant API key does not expire. Square accepts either the
studio application's non-expiring personal/Sandbox access token or a complete
expiring OAuth credential with the same refresh fields. CURRENT automatically
refreshes complete Square and SumUp OAuth credentials and persists rotated
tokens behind a durable single-writer lease. Other OAuth providers remain
manual rotation until their provider-specific refresh contract is implemented.
An unusable token fails closed and is never silently replaced or routed to
another merchant account.

SumUp is additionally fail-closed per merchant for recurring payments. The
owner screen records a public boolean named `recurringPaymentsCertified`; it is
not a secret. CURRENT leaves it false until SumUp has approved saved-card
tokenisation and merchant-initiated payments for that exact account and the
studio has completed one real sandbox setup plus one off-session charge. While
false, account health omits the saved-method and off-session capabilities, so
the account cannot be activated as a complete location route. Changing this
flag is done through verified credential rotation and takes effect server-side
without an app release.

SumUp customer checkout can save a card through two separate checkouts. The
embedded widget first completes a reimbursed one-unit verification with explicit
save consent and bank authentication. The server then verifies the exact
merchant, customer, purchase, setup and active instrument before charging the
original purchase with that token. Retries reuse both checkout references;
terminal purchases are read rather than charged again. Hosted checkout cannot
bypass this setup. Customer-confirmed saving does not grant automatic-renewal
authority. This path remains blocked while `recurringPaymentsCertified` is false,
and its mock tests do not certify an actual merchant.

SumUp checkout references use a conservative 48-character bound. A sandbox
widget test rejected a 64-character reference with HTTP 500 and reached 3DS
after shortening the same unpaid setup to 48. Legacy references are checked
before creating a replacement; an oversized pending legacy checkout requires
review. Recurring setup recovery accepts the bounded fingerprint only for the
verified SumUp adapter.

During sandbox key replacement, the replacement key could read the merchant
and old checkouts but returned 404 for the old key's customer and instruments.
Do not assume merchant identity alone proves saved-card continuity across API
keys. Preserve historical credentials and verify customer/instrument access
before replacing a key used by real memberships.

Direct PayPal is deliberately REST-app-credential-only. Initial account setup
accepts the studio app's `clientId` and `clientSecret`; after CURRENT generates
the account-specific webhook URL, the studio registers it on that exact REST
app and rotates the credential with the resulting `webhookId`. PayPal webhook
verification fails closed until that ID is present and a real signed event has
been verified.

Unknown input properties, unsupported credential fields, control characters, oversized secrets,
and provider/environment mismatches are rejected. Account-validation adapters are wired for all
six connection-catalog providers. The catalog still reports certification false until each processor has
passed the separate live/sandbox credential, payment, refund, webhook, and renewal certification
run; mocked contract tests do not claim live certification.

Stripe, Revolut and Square use a dedicated `webhookSecret`. Direct PayPal uses
its REST-app `webhookId`. The verification credential is optional only on the
first account-create request because providers such as Stripe do not reveal
the signing secret until after the generated Current webhook URL has been registered. The owner
must add the account, copy and register its URL, then rotate/update the credentials with both the
merchant credential and generated verification credential; rotation rejects a missing one for
these four providers. Mollie and SumUp independently
fetch the referenced resource using the merchant credential.

Provider account health never marks a webhook ready. A new endpoint starts `PENDING`, including
during the two-step setup above. Its first valid event using the current credential changes it to
`ACTIVE` and makes the webhook capability available.

## Live provider certification gate

New live payment accounts and new live route activations are denied by default. Sandbox accounts
remain available for integration testing. To enable a provider after it has passed the full live
certification run, add its provider enum name to the server-only comma-separated allowlist:

```dotenv
PAYMENT_LIVE_PROVIDER_ALLOWLIST="STRIPE,MOLLIE"
```

Leaving `PAYMENT_LIVE_PROVIDER_ALLOWLIST` empty blocks every provider from creating a new live
account or activating a new live route. Unknown names are ignored. Valid
connection-catalog names are `STRIPE`, `REVOLUT`, `MOLLIE`, `SQUARE`, `PAYPAL`,
and `SUMUP`. Retired historical enum values cannot be used for new connections
or routes.

The allowlist is an operational go-live switch, not proof of certification by itself, and it does
not change the catalog's `certified` field. Add a provider only after its certification evidence
has been reviewed. Removing a provider stops future live account creation and route activation;
it deliberately does not interrupt existing pinned live payments, renewals, refunds, disputes, or
reconciliation work, because doing so could strand in-flight subscriptions and customer money.

Studio owners can perform these operations from
`/studio/settings/payment-providers`. Activating a replacement route takes effect server-side for
new transactions immediately, without a mobile or web app release. Existing transactions remain
pinned to their original account.

## Required production vault configuration

Account listing and the catalog remain readable without credential storage. Credential creation,
rotation, revalidation, and revocation fail closed with HTTP 503 unless all of the following have
been completed:

1. Enable Supabase/Postgres Vault and apply the provider-account database migration.
2. Give the server-only database role the minimum Vault permissions documented in
   `docs/payment-provider-credential-vault.md`.
3. Review application, Prisma, pooler/proxy, and PostgreSQL logging. SQL bind values and statements
   passed to Vault must not be logged. Record that completed operational review by setting
   `PAYMENT_PROVIDER_SENSITIVE_SQL_LOGGING_REVIEWED=true`.
4. Set `PAYMENT_PROVIDER_CREDENTIAL_VAULT_ENABLED=true`.
5. Set `PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING` to a compact JSON object containing one or
   more 32-byte base64 keys. For example:

   ```json
   {"activeKeyId":"2026_08","keys":{"2026_08":"BASE64_ENCODED_32_BYTE_KEY"}}
   ```

   Generate and store the key with the production secret manager; do not commit it to the repo or
   place it in a studio-accessible setting. Keep retired key IDs in the keyring until every
   envelope encrypted by them has been rotated.
6. Confirm the production database backup/restore runbook preserves both the application keyring
   and the Vault root-key material.
7. Exercise create/read/rotate/revoke against a dedicated staging Vault with SQL and proxy logging
   inspected before enabling the flags in production.

The runtime uses constant parameterized SQL statements and an additional AES-256-GCM envelope.
Missing flags, an invalid keyring, unavailable Vault functions, or a backend error produce only a
redacted 503 response. The implementation never falls back to a database text column or an
in-memory production store.

## Rotation and account removal

Rotation is deliberately versioned. The replacement is vaulted and validated against the same
merchant account first. Only then does a locked database transaction create the next version and
mark the old one historical. If provider validation or the database write fails, the replacement
vault entry is revoked and the old active version remains usable.

Webhook readiness returns to `ROTATING` when credentials change. Current first tries the new
credential. For at most 24 hours it may also verify a delivery with only the immediately previous
credential, which covers provider dashboard propagation without accepting an arbitrary older
secret. A delivery verified with the previous secret is processed but does not complete rotation.
The first delivery verified with the current secret returns the endpoint to `ACTIVE`; after the
24-hour window the previous secret fails closed.

“Switch away” is the routine way to stop an account receiving new transactions. “Account lost” is
the emergency path for compromised or permanently inaccessible credentials. Permanent retirement
is only available after the safer planned-switch path and the zero-dependency process below. None
of these actions deletes payment, refund, subscription, webhook, route, or account history.

When an account serves multiple locations, Vault, or studio-level transactions, the whole-account
“Switch away” action is refused. Use **Finish a location switch safely** in the owner payment settings
instead. That workflow requires the replacement account's active `OFF_SESSION` and
`SAVED_METHOD_SETUP` routes for one exact location/currency, pauses only unambiguous
CURRENT-scheduled plans in that scope, and leaves the shared account enabled for every other scope.
However, any processor-managed subscription that may still charge blocks the entire location switch
before those plans are changed. The studio must audit every external schedule and then migrate it or
confirm its cancellation with the processor before previewing the complete switch again. CURRENT
does not accept “leave it pinned on the old account” as a safe location-switch result, and a local
paused, broken, or superseded label is not proof that external billing stopped. A lost or revoked
source account cannot use this planned workflow; it must use “Account lost” and external
reconciliation.

## Permanent retirement after a planned switch

Permanent retirement is deliberately separate from “Switch away”. A planned switch immediately
stops new routing but retains the old credential so pinned refunds, uncertain payments,
subscriptions, and verified webhooks can finish. The owner must not finalize retirement until the
preview says all of these local counts are zero:

- active routes, unsettled payments, and non-terminal or outcome-unknown operations;
- active, paused, pending, or broken billing agreements and unresolved billing attempts;
- pending refunds, every dispute not in the exact `WON`, `LOST`, or `CANCELED`
  state (including `UNKNOWN`), and unresolved/dead-letter webhook events; and
- active saved-payment methods or mandates.

The local dispute ledger is intentionally fail-closed: an unrecognized provider status remains
`UNKNOWN` and blocks account disablement and retirement. CURRENT still has no certified
cross-provider API for deleting merchant-dashboard webhooks, revoking an API key/OAuth grant, or
proving that every external dispute and chargeback is closed. The preview therefore names the
processor and connection-specific manual work. Completion requires the owner
to confirm all three items and provide a provider audit receipt, case number, or change-log
reference. The response and retained metadata explicitly say
`OWNER_ATTESTED_NOT_PROVIDER_VERIFIED`; they never describe this as provider-API verification.

A signed dispute webhook enters the local ledger only when its signed local payment id or exact
provider payment reference resolves to one Payment on the same studio-owned provider account.
The worker locks that account, Payment, and existing dispute before applying the event. Missing,
ambiguous, or contradictory payment identity remains in the webhook inbox for retry and then
manual/dead-letter review; it still blocks raw disablement and permanent retirement. A valid
dispute event changes liability records only—it never changes a booking, credit, membership,
subscription, store order, entitlement, or Payment status. The retirement preview returns bounded
local dispute and unresolved-inbox review items, labelled
`LOCAL_LEDGER_ONLY_OWNER_ATTESTATION_REQUIRED`; it is not provider reconciliation evidence.

The required request shape is:

```json
{
  "confirmation": "FINALIZE RETIREMENT provider-account-id",
  "evidenceReference": "provider-audit-or-case-reference",
  "acknowledgements": {
    "webhookDisabledAtProvider": true,
    "credentialRevokedAtProvider": true,
    "externalLiabilitiesResolved": true
  }
}
```

Do not paste a credential, webhook signing secret, or card data into `evidenceReference`.

Finalization is two-phase and retry-safe. Under an account row lock CURRENT rechecks dependencies,
disables local webhook ingress, and records an in-progress retirement marker. That marker blocks
every later provider execution, including refunds and reconciliation. CURRENT then destroys all
local vault entries. A second locked dependency check must still be zero before credential rows and
the account are marked `REVOKED`. A vault failure leaves the account disabled with webhook ingress
off and can be retried; it is not reported as complete. No provider adapter currently performs the
external dashboard cleanup automatically, so the manual evidence requirement applies to all six
processors.
