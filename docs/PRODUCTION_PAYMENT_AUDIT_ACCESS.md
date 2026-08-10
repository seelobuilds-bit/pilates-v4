# Temporary read-only production payment audit

This access is for investigating subscriptions, payment failures, credits,
bookings and refunds before the provider-neutral migration. It does not grant
access to Supabase Auth, Storage, Vault, provider credentials or application
writes.

## Owner setup

1. Open the **production** Supabase project and verify its project name and
   project reference before doing anything.
2. Generate a new random password in a password manager. Do not reuse the
   Supabase project password or any application/provider secret.
3. Open **SQL Editor → New query**.
4. Open `prisma/sql/create_production_payment_audit_access.sql`, replace both
   occurrences of `REPLACE_WITH_A_NEW_RANDOM_PASSWORD`, and run the query once.
5. Click **Connect** in Supabase and copy the **Session pooler** connection
   string on port 5432. Replace the username `postgres.PROJECT_REF` with
   `current_payment_audit_ro.PROJECT_REF`, then replace the password. If the
   password contains punctuation, URL-encode it or use an alphanumeric random
   password to avoid connection-string encoding mistakes.
6. In the repository root create `.env.production.audit.local` containing only:

   ```dotenv
   PROD_AUDIT_DATABASE_URL="postgresql://current_payment_audit_ro.PROJECT_REF:PASSWORD@POOLER_HOST:5432/postgres?sslmode=require"
   ```

   `.env.production.audit.local` is covered by the repository's `.env*`
   ignore rule. Do not send the completed URL or password through chat and do
   not add it to Vercel.
7. Send this exact authorization in the Codex task:

   ```text
   I authorise Codex to use the dedicated current_payment_audit_ro production
   connection for SELECT-only analysis of subscriptions, payments, billing
   attempts, credits, bookings and refunds. No database writes, DDL, provider
   API calls, Vercel Production changes, deployment, or changes to main are
   authorised.
   ```

Codex must first verify that the session is read-only and that an attempted
write is rejected, inside a transaction that is rolled back, before running
the audit queries.

## Removal

After the final audit report is accepted, run
`prisma/sql/remove_production_payment_audit_access.sql` in the production SQL
Editor and delete `.env.production.audit.local` locally.
