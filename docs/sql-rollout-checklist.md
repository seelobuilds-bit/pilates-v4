# SQL Rollout Checklist

Keep this as the source of truth when rolling recent wave work to production.

## Applied to production
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_wave2_client_notes_and_cancellation_window.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_wave3_booking_flow_config.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_wave4_growth_reviews.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_automation_jobs.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_studio_location_session_timezones.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_owner_social_event_registrations.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_automation_segment_targeting.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_multi_segment_targets.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_waves5_6_7_foundation.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_store_custom_products_and_embed_offers.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_wave6_7_forms_and_client_purchases.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_form_request_submission_versioning.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_form_signed_evidence.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_forms_contact_and_automation_links.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_forms_template_content.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_wave7_form_snapshots_and_soft_delete.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_studio_feature_visibility_config.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_platform_feature_visibility_config.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_social_flow_event_platform_event_id.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_multi_stripe_accounts.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_multi_stripe_accounts_allowed.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_teacher_module_toggles.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_waitlist_notification_channels.sql`
- 2026-05-27 production catch-up: applied the previously pending production SQL needed by current `main`: `add_form_request_submission_versioning.sql`, `add_form_signed_evidence.sql`, `add_client_form_audit_events.sql`, `add_demo_feature_visibility_config.sql`, `add_client_marketing_consent.sql`, `add_multi_stripe_accounts.sql`, and `add_multi_stripe_accounts_allowed.sql`. No data was deleted; existing counts for `Studio`, `Client`, and `Payment` were unchanged. The multi-Stripe rollout backfilled 1 `StudioStripeAccount` and 64 `ClientStripeCustomer` rows from existing production Stripe/client records, then RLS and anon/authenticated grant revokes were applied to the new multi-Stripe tables.
- 2026-06-24 production/main catch-up: applied `add_entitlement_credit_grants.sql`, `add_reporting_performance_indexes.sql`, `add_studio_report_snapshots.sql`, `add_studio_report_freshness.sql`, `enable_rls_flagged_tables.sql`, and `revoke_public_table_grants_flagged_tables.sql`. Verification passed afterward with 31 standalone SQL files checked, 125 public tables checked, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. Internal rebilling remains disabled by application env unless `INTERNAL_REBILLING_ENABLED=true`.
- 2026-06-25 production/main catch-up: applied `add_membership_advance_booking_reservations.sql` from the direct database URL configured in `/Users/charlie/Development/pilates-v4/.env.local`. Verification passed afterward with 32 standalone SQL files checked, 125 public tables checked, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants.
- 2026-07-12 production cancellation/refund safety rollout: applied `add_payment_refund_ledger.sql` after a fresh custom-format production backup. The migration added the empty `PaymentRefund` ledger plus nullable exact booking-cash allocation fields; it did not backfill or rewrite existing bookings, payments, or credit ledgers. Counts immediately after migration were 3 studios, 30,134 bookings, 12,247 payments, 1,475 credit-ledger rows, and 0 refund-ledger rows. All refund constraints and restrictive foreign keys validated, `PaymentRefund` RLS was enabled, and it had 0 anon/authenticated grants. The global verifier separately reported two pre-existing launch-email audit tables with RLS disabled; they were not changed by this payment rollout.

## Applied to staging on 2026-05-14
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_client_form_audit_events.sql` - applied to staging before PR #185 preview/staging QA so app code can record sent/opened/signed/signed-copy/evidence-export events.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_demo_feature_visibility_config.sql` - applied to staging to add `PlatformSetting.demoFeatureVisibilityConfig` for demo-specific feature visibility controls.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_client_marketing_consent.sql` - applied to staging for default-off email/SMS marketing consent columns and indexes.

## Applied to staging on 2026-06-24
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_entitlement_credit_grants.sql` - applied for expiring class-pack/membership credit grants and internal booking-plan rebilling fields.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_reporting_performance_indexes.sql` - applied reporting/store revenue indexes.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_studio_report_snapshots.sql` - applied studio report snapshot cache table with RLS/revokes.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_studio_report_freshness.sql` - applied report freshness/versioning table and indexes with RLS/revokes.
- `/Users/charlie/Development/pilates-v4/prisma/sql/enable_rls_flagged_tables.sql` and `/Users/charlie/Development/pilates-v4/prisma/sql/revoke_public_table_grants_flagged_tables.sql` - rerun after adding `WebsiteCopySubmission` to the lock-down list. Verification passed afterward with 31 standalone SQL files checked, 125 public tables checked, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants.

## Applied to staging on 2026-06-26
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_teacher_booking_multi_seat.sql` - applied for teacher-added guest bookings, multi-seat booking rows, grouped-seat metadata, external payment collection, and removal of the old one-client-one-class unique index so intentional multi-seat bookings can be represented.

## Pending production rollout
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_provider_neutral_payment_foundation.sql` - additive provider-neutral payment foundation for the Ryft test rollout. Apply it with `psql -v ON_ERROR_STOP=1 -f ...` (or an equivalent runner that does **not** wrap the whole file in an outer transaction), because Prisma-aligned indexes are built with `CREATE INDEX CONCURRENTLY`. The file uses a five-second lock timeout, avoids unbounded historical-row backfills, is safe to rerun, enables RLS, and revokes `PUBLIC` plus Supabase `anon`/`authenticated` roles when present. Apply to a backed-up non-production database first, run `pnpm test:ryft:migration-readiness` and `pnpm db:verify:sql-rls`, and keep every studio on `STRIPE` until its active Ryft account, webhook, sandbox payment/refund, recurring-consent, and reconciliation checks pass. Legacy Stripe identifiers remain in their original columns for rollback and historical refunds.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_backup_stripe_processor.sql` - additive processor pinning plus durable backup-settlement evidence fields. It uses a short lock timeout and defers constraint validation. Apply and verify this before deploying or enabling the standalone backup Stripe processor; leave `STRIPE_BACKUP_ENABLED=false` until the ownership, webhook, and currency smoke tests in `docs/backup-stripe-processor-runbook.md` pass.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_studio_backup_stripe_toggle.sql` - additive, default-off HQ per-studio backup Stripe control. Apply it after the processor-pinning SQL and before deploying the HQ toggle or payment routing that reads `Studio.backupStripeEnabled`.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_client_form_audit_events.sql` - do not apply to production until final production rollout approval.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_demo_feature_visibility_config.sql` - do not apply to production until final production rollout approval.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_client_marketing_consent.sql` - do not apply to production until final production rollout approval.

## Verified in the current configured database
- `pnpm db:verify:sql-rls` on 2026-05-12 checked 21 standalone SQL files, 118 public tables, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants in the database currently configured by `.env.local`. Required rollout checks passed; `add_client_form_audit_events.sql` is reported as pending because the additive table has not yet been applied to the configured database.
- `pnpm db:verify:sql-rls` on 2026-05-13 was rerun after adding demo-specific feature visibility and marketing consent, and correctly failed because the currently configured database is missing `PlatformSetting.demoFeatureVisibilityConfig`, the four `Client` marketing consent columns, and the two marketing consent indexes. The same run also reported the optional `ClientFormAuditEvent` table/index/constraint checks as pending additive rollout, while still checking 118 public tables with 0 public tables missing RLS and 0 flagged anon/authenticated grants.
- `pnpm db:verify:sql-rls` was rerun again on 2026-05-13 after the studio email routing guard. The result is unchanged: demo feature visibility SQL, marketing consent SQL, and additive form audit-event SQL are still pending in the currently configured database; public-table RLS/grant checks still report 118 public tables checked, 0 public tables missing RLS, and 0 flagged anon/authenticated grants.
- `SQL_RLS_DATABASE_URL="$SQL_RLS_DATABASE_URL" pnpm db:verify:sql-rls` on 2026-05-14 passed against staging after applying `add_demo_feature_visibility_config.sql`, `add_client_marketing_consent.sql`, and `add_client_form_audit_events.sql`. The run checked 25 standalone SQL files, 119 public tables, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_location_scoped_credits.sql` - adds the HQ-controlled location-scoped credit feature, per-location balances, and an append-only credit ledger. Apply before any dry-run import that needs NI and IE credits to remain separate.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_entitlement_credit_grants.sql` - adds expiring grant lots for class packs, memberships, imports, manual adjustments, and refunds, plus internal membership billing fields on booking plans.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_reporting_performance_indexes.sql` - adds concurrent indexes used by reporting and store revenue queries.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_studio_report_snapshots.sql` - adds the studio report snapshot cache table.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_studio_report_freshness.sql` - adds the studio report freshness table and snapshot version indexing.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_membership_advance_booking_reservations.sql` - adds booking-level tracking for membership credits reserved against the next billing period, including the reservation status and interval window.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_teacher_booking_multi_seat.sql` - adds teacher guest booking and multi-seat booking metadata, the `PaymentCollectionMethod.EXTERNAL` enum value, and drops the old `Booking_clientId_classSessionId_key` unique index so intentional duplicate-seat rows can be stored.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_multi_stripe_accounts.sql` - `StudioStripeAccount`, `ClientStripeCustomer`, account-scoped Stripe columns, and related constraints are present in the database currently configured by `.env.local`. Confirm the same against staging/production before deploying code that depends on multi-Stripe.
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_multi_stripe_accounts_allowed.sql` - adds the HQ-controlled `Studio.multiStripeAccountsAllowed` entitlement and backfills it for studios that already had multi-Stripe active.
- Read-only verifier added on branch `codex/platform-completion-safety-sql-rls`: run `pnpm db:verify:sql-rls` with `SQL_RLS_DATABASE_URL`, `DIRECT_URL`, or `DATABASE_URL`. Explicit shell env wins, then `.env.local`, then `.env`.

## Before the next production rollout
1. Confirm `staging` is at the intended release commit.
2. Confirm every SQL file required by the target commit is already present in the target database, especially `add_multi_stripe_accounts.sql` for multi-Stripe, `add_membership_advance_booking_reservations.sql` for next-period membership credit reservations, `add_client_form_audit_events.sql` for form legal-evidence audit events, `add_demo_feature_visibility_config.sql` for demo-specific feature visibility, and `add_client_marketing_consent.sql` for consent-filtered marketing delivery.
3. Run `pnpm db:verify:sql-rls` against the staging database again after PR #185 merges to `staging`; run it against production only after explicit production rollout approval.
4. Re-check homepage demo embed, Growth Academy event registration, review flow, booking timezone rendering, marketing segment targeting, Wave 5 class flows/training, Wave 6 store/commerce, Wave 7 forms/waivers, and social inspiration flows.
5. Merge `staging` into `main`.
6. Verify production endpoints that depend on schema updates.

## Notes
- Public store Stripe checkout hardening on 2026-05-13 uses existing `Payment`, `MerchOrder`, `StudioStripeAccount`, and `ClientStripeCustomer` fields; no new SQL file is required for that slice. Still verify `add_multi_stripe_accounts.sql` is present before staging/prod checkout QA because connected-account routing depends on it.
- Booking add-on checkout surfacing on 2026-05-13 uses existing `StudioStore.showOnBookingEmbed`, `StudioProduct.showOnBookingEmbed`, and `StudioProduct.bookingEmbedLabel` fields from `add_store_custom_products_and_embed_offers.sql`; no additional SQL is required for that slice.
- Store revenue reporting on 2026-05-13 uses existing `MerchOrder`, `Payment`, and `StudioStripeAccount.locationId` fields; no additional SQL is required. Staging/prod QA still depends on `add_store_custom_products_and_embed_offers.sql` and `add_multi_stripe_accounts.sql` being applied where store checkout and connected-account location attribution are tested.
- `add_owner_social_event_registrations.sql` is required for studio-owner live event registration.
- The timezone rollout depends on `Studio.timezone`, `Location.timezone`, and `ClassSession.timezone` being present in the target DB.
- `add_wave2_client_notes_and_cancellation_window.sql` was required to fix production HQ loading after the dashboard started reading `Studio.nonRefundableCancellationHours`.
- `add_automation_segment_targeting.sql` is required before automations can target saved audience segments.
- `add_multi_segment_targets.sql` upgrades campaigns and automations from single-segment targeting to multi-segment targeting while backfilling existing selections.
- `add_waves5_6_7_foundation.sql` is the shared schema foundation for Wave 5 core, Wave 6 commerce/payments, and Wave 7 forms.
- `add_store_custom_products_and_embed_offers.sql` adds studio-owned product support plus per-product booking add-on fields.
- `add_wave6_7_forms_and_client_purchases.sql` adds client-signable form requests plus initiated-by attribution and fulfillment metadata for studio merch orders.
- `add_form_request_submission_versioning.sql` links signed form submissions back to the specific form request token so already-sent/signed evidence remains versioned instead of collapsing by client/template.
- `add_form_signed_evidence.sql` stores the immutable signed evidence hash/JSON and signed-copy generation timestamp on `ClientFormRequest`.
- `add_forms_contact_and_automation_links.sql` adds form contact metadata plus automation-linked form sending.
- `add_forms_template_content.sql` adds full template document content for waivers/contracts.
- `add_wave7_form_snapshots_and_soft_delete.sql` adds request snapshots plus soft delete support for templates.
- `add_client_form_audit_events.sql` adds append-only form audit events for sent/opened/signed/signed-copy/evidence-export activity and enables RLS on the new table.
- `add_studio_feature_visibility_config.sql` adds per-studio HQ-controlled feature visibility.
- `add_platform_feature_visibility_config.sql` adds the HQ-wide feature visibility override layer.
- `add_demo_feature_visibility_config.sql` adds an HQ demo-account-only feature visibility override layer on `PlatformSetting`.
- `add_client_marketing_consent.sql` adds default-off email/SMS marketing consent fields and indexes on `Client`.
- `add_social_flow_event_platform_event_id.sql` adds deduplication for Instagram/social flow webhook events.
- `add_multi_stripe_accounts.sql` adds per-location/currency connected accounts, account-scoped client Stripe customers, and stored connected-account IDs on payments/subscriptions for future refunds/cancellations.
- `add_multi_stripe_accounts_allowed.sql` adds the HQ permission gate for multi-account/multi-currency Stripe access; studios without this flag stay on one Stripe account and one studio currency.
- `add_location_scoped_credits.sql` adds the HQ permission gate and data structures for per-location client credit balances. It must remain off for ordinary single-credit-balance studios.
- `add_teacher_module_toggles.sql` adds owner-controlled teacher visibility toggles for modules such as reports, inbox, and class flows.
- `add_waitlist_notification_channels.sql` adds per-studio waitlist notification controls for email/SMS/chat behavior.
- `add_reformed_launch_email_audit.sql` adds launch email audit run/recipient tracking for controlled Reformed-style rollout emails. Apply only when that launch tooling is being used for a studio.
- Production was brought up to date with the full staging SQL list on 2026-04-27 before merging `staging` into `main`.
