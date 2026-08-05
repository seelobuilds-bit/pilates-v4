# Staging provider-payment recovery

## What happened

On 2026-08-04, during final verification of the provider-payment branch, a
saved baseline Prisma schema was intended to be pushed to a disposable local
database. Only `DATABASE_URL` was replaced. The schema also declares
`directUrl = env("DIRECT_URL")`, so Prisma CLI used the existing staging direct
URL instead.

The command removed staging's extra legacy `PaymentOperation` table and then
failed on the pre-existing `SocialMediaFlowEvent_platformEventId_key` index.
This was a staging schema/data change. It did not make a provider call, charge
or refund, and the separately configured production URL was not targeted.

## Evidence retained before the loss

The forced-read-only report taken before the incident recorded:

- 3 rows, all provider `RYFT` and status `SUCCEEDED`;
- one `CREATE_CUSTOMER`, one `CREATE_PAYMENT`, and one `CONFIRM_PAYMENT`;
- all 3 linked to a studio and 2 linked to a local Payment;
- creation times from `2026-07-14T16:08:40.300Z` to
  `2026-07-14T16:11:06.378Z`;
- 3 valid SHA-256 request fingerprints;
- attempt counts between 0 and 1; and
- no retained row IDs, provider resource IDs, metadata, credentials or
  idempotency values, by design.

After the incident, forced-read-only checks confirmed the table is absent from
staging. A staging-to-baseline schema diff showed only three pre-existing index
create/rename differences still pending. Because there was no complete
pre-incident catalog snapshot, this evidence must not be overstated as proof
that no other untracked database object existed.

## Safest recovery

Do not roll the live staging database backwards in place. That could erase
unrelated work completed after the recovery timestamp.

1. Obtain explicit recovery approval and identify the Supabase staging project
   from `SUPABASE_STAGING_DIRECT_URL`. Do not use the production project.
2. Restore a backup or point-in-time snapshot from immediately before the
   incident into a temporary isolated database or project.
3. Run the read-only legacy-operation report against the restored copy and
   require the retained aggregate evidence above to match exactly.
4. Export only the restored `PaymentOperation` definition and its 3 rows to an
   encrypted, access-controlled recovery artifact. Do not expose provider IDs,
   metadata or client-linked fields in chat or logs.
5. Review the rows against the surviving candidate Payment record and Ryft
   sandbox evidence. Do not invent an account, credential, customer or payment
   mapping when exact identity cannot be proved.
6. Choose one separately approved outcome:
   - restore the legacy table exactly for audit/reconciliation before running a
     reviewed canonical conversion; or
   - archive the rows as historical evidence and explicitly approve their
     retirement if staging-only data is disposable.
7. Take and verify a fresh staging backup before any restore or canonical
   migration. Rerun the forced-read-only report, then the payment SQL/RLS
   postflight. Keep all live-provider and internal-rebilling gates disabled.

If no backup or point-in-time source exists, the 3 rows cannot be safely
reconstructed from the retained aggregates. Surviving Payment records may help
identify the affected test transactions, but they cannot reproduce the exact
operation key, request fingerprint, provider resource identity and metadata.

A post-incident read-only audit found one unique successful online EUR booking
Payment without Stripe identity, created 1.943 seconds before the retained
operation window. It has one confirmed Booking and no linked credits, plan,
billing attempt, gift, store order, refund or promotion. This is strong evidence
for the affected Ryft test payment, but it still cannot reconstruct either
payment operation or prove the customer-operation identity. The pre-incident
`paymentId=2` aggregate means two operation rows carried a Payment link; it does
not mean two distinct Payment records survived.

## Prevention now in the branch

`pnpm payments:migrate:test-local` requires all of the following before it can
run a destructive Prisma baseline push:

- the dedicated `PAYMENT_MIGRATION_TEST_DATABASE_URL` variable;
- a loopback host and explicit port;
- a database beginning with
  `current_provider_payment_migration_test_`;
- an explicit disposable-database confirmation;
- an existing baseline schema path;
- the database-reported name and address matching the approved target; and
- local Supabase-like roles needed to exercise the RLS grant block.

The runner overwrites both `DATABASE_URL` and `DIRECT_URL` for every child
process, applies the SQL twice, requires a clean Prisma schema diff, and checks
that all 13 provider tables have RLS with zero grants to `anon`,
`authenticated` and `service_role`. It does not fall back to application URLs.
