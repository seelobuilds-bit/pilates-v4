# Full studio support access

This feature lets one explicitly authorized `HQ_ADMIN` enter a studio's normal owner dashboard without learning, sharing, or resetting the studio owner's password. The effective tenant and role become the selected studio and `OWNER`; the real actor remains the HQ user.

## Security properties

- Permission is denied by default through `User.canImpersonateStudios`.
- Starting access requires the HQ user's current password and a reason of at least 10 characters.
- The browser receives only a random opaque token in a `HttpOnly`, `SameSite=Lax`, production-`Secure` cookie. Only its SHA-256 hash is stored.
- Sessions expire after 30 minutes by default. `STUDIO_SUPPORT_ACCESS_TTL_MINUTES` may set 5–60 minutes.
- Starting a new session revokes any prior active session for that HQ user.
- Five failed password confirmations in 15 minutes temporarily block new sessions.
- The studio dashboard displays a persistent full-access banner and expiry timer.
- Every non-read API request made during support access is recorded with actor, studio, session, path, method, time, IP, and user agent. Request bodies and secrets are never recorded.
- The access session has the studio owner's full application permissions, including Stripe embedded payments and payouts. Existing provider and studio configuration still applies.

## Rollout order

1. Back up the target database.
2. Apply `prisma/sql/add_studio_support_access.sql` to staging.
3. Run the SQL/RLS readiness verifier against staging.
4. Deploy the feature branch to staging and test entry, payout-page loading, one reversible write, audit events, exit, expiry, and permission revocation.
5. Apply the same SQL to production, verify it, then deploy the already-tested application build.
6. Grant the permission only to the exact software-owner HQ login, separately in staging and production.

The configuration command is dry-run unless `--apply` and the exact confirmation phrase are both supplied. It refuses generic `DATABASE_URL`/`DIRECT_URL` values and accepts only the explicitly named staging or production direct URL.

```bash
npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/configure-studio-support-access.ts \
  --target=staging \
  --email=owner@example.com

npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/configure-studio-support-access.ts \
  --target=staging \
  --email=owner@example.com \
  --apply \
  --confirm=GRANT:staging:owner@example.com
```

Use `--revoke` and `--confirm=REVOKE:<target>:<email>` to remove permission and terminate that user's active support sessions.

## Operating flow

1. Sign in to the HQ dashboard with the authorized account.
2. Open **Studios**, then select the target studio.
3. Choose **Enter studio admin**.
4. Record the ticket or operational reason and confirm the HQ password.
5. Perform the required work. The amber banner must remain visible.
6. Choose **Exit studio** immediately after finishing.

Never grant this permission to a shared account. Revoke it immediately if the software-owner account is suspected to be compromised.
