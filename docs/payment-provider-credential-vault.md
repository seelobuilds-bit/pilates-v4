# Payment provider credential vault

Payment provider secrets must enter the application only as a
`PaymentProviderCredentialPayload` and must immediately be passed to
`PaymentProviderCredentialVault.store`. The returned `credentialRef` is the only secret-storage
value that belongs in `PaymentProviderAccount`, `PaymentProviderCredentialVersion`, payment
operation, routing, logging, analytics, or audit records.

Use `toPaymentCredentialPersistencePointer` when building a credential-version database write.
Use `toPublicPaymentCredentialSummary` for API responses. The latter deliberately omits both
secret values and the opaque Vault reference.

## Production backend

`PostgresVaultPaymentCredentialBackend` implements the backend using the Supabase/Postgres Vault
extension. It uses only parameterized statements and stores a canonical, versioned JSON envelope
as one encrypted Vault secret. It supports availability checks, create, read, OAuth token refresh,
and revocation. It never includes a plaintext value in SQL text or an error.

The injected `SensitiveParameterizedSqlExecutor` is a security boundary. Its implementation must:

- bind every value separately from the statement;
- disable application and ORM query-parameter logging;
- disable database/proxy statement and bind-parameter logging for these calls;
- use a server-only database role that can access the Vault functions/view;
- never be made available to browser, mobile, `anon`, or `authenticated` database roles.

Supabase warns that statement logging can persist plaintext arguments passed to Vault functions.
Production activation therefore requires a reviewed database logging configuration, not merely a
`sensitiveValuesAreNeverLogged: true` marker in code. The executor must not be enabled until that
review has been completed. See the official [Supabase Vault documentation](https://supabase.com/docs/guides/database/vault).

The database role needs access to `vault.create_secret`, `vault.update_secret`,
`vault.decrypted_secrets`, and deletion from `vault.secrets`. Grant only those permissions. Do not
grant general Vault access to application-facing roles.

Supabase Vault encryption keys also need to be included in the database backup/restore runbook.
Moving a SQL dump to a different project without its corresponding Vault root key can leave the
restored secrets unreadable.

## Rotation and revocation

API-key or key-pair rotation creates a new immutable Vault reference. The safe order is:

1. Store and validate the replacement credentials.
2. Insert a new credential-version record containing only the new reference.
3. Mark the previous version historical and route new operations to the replacement.
4. Keep the previous Vault secret while payments, refunds, disputes, webhooks, or subscriptions
   still depend on it.
5. Revoke it only after the historical-liability checks pass.

`rotate` intentionally does not revoke the old reference. This prevents a database failure between
the two actions from making in-flight financial operations unrecoverable.

Routine OAuth access-token refresh is different: `refreshOAuthCredentials` updates the same Vault
reference and is restricted to an `OAUTH2` payload with an identical provider/environment scope.
Provider-specific validation still applies. Direct PayPal accepts only a
`KEY_PAIR` payload containing its REST app Client ID and Client Secret, plus the
account-specific Webhook ID after endpoint registration. Square accepts the
studio application's personal/Sandbox access token without refresh fields. If
any expiring Square OAuth refresh field is supplied, the exact access-token
expiry, client ID, client secret and refresh token must all be present. SumUp
accepts either a studio-owned merchant API key or a merchant-user OAuth
authorization-code token; client-credentials tokens are rejected. SumUp OAuth
also requires the issuing client ID, client secret, access-token expiry and
refresh token. Refreshed Square and SumUp OAuth values replace the same encrypted
Vault secret only while one durable credential-version lease is held.

## Test boundary

`InMemoryPaymentCredentialBackend` is injectable and intended for tests only. The focused test
covers canonical validation, strict reference parsing, rotation, OAuth refresh, revocation,
provider/environment isolation, public/persistence redaction, backend-error redaction, and the SQL
backend's parameterization. A live Supabase Vault permissions/logging test is still required in a
dedicated staging project before production activation.
