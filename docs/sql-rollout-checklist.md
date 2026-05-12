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
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_forms_contact_and_automation_links.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_forms_template_content.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_wave7_form_snapshots_and_soft_delete.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_studio_feature_visibility_config.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_platform_feature_visibility_config.sql`
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_social_flow_event_platform_event_id.sql`

## Verified in the current configured database
- `/Users/charlie/Development/pilates-v4/prisma/sql/add_multi_stripe_accounts.sql` - `StudioStripeAccount` and related columns are present in the database currently configured by `.env.local`. Confirm the same against staging/production before deploying code that depends on multi-Stripe.
- RLS check on 2026-05-12 found 118 public tables and 0 public tables with RLS disabled in the database currently configured by `.env.local`.
- Read-only verifier added on branch `codex/platform-completion-safety-sql-rls`: run `pnpm db:verify:sql-rls` with `SQL_RLS_DATABASE_URL`, `DIRECT_URL`, or `DATABASE_URL`. Explicit shell env wins, then `.env.local`, then `.env`. The current configured database passed on 2026-05-12 with 20 standalone SQL files checked, 118 public tables, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants.

## Before the next production rollout
1. Confirm `staging` is at the intended release commit.
2. Confirm every SQL file required by the target commit is already present in the target database, especially `add_multi_stripe_accounts.sql` for multi-Stripe.
3. Run `pnpm db:verify:sql-rls` against the staging database and production database before promoting SQL-dependent code.
4. Re-check homepage demo embed, Growth Academy event registration, review flow, booking timezone rendering, marketing segment targeting, Wave 5 class flows/training, Wave 6 store/commerce, Wave 7 forms/waivers, and social inspiration flows.
5. Merge `staging` into `main`.
6. Verify production endpoints that depend on schema updates.

## Notes
- `add_owner_social_event_registrations.sql` is required for studio-owner live event registration.
- The timezone rollout depends on `Studio.timezone`, `Location.timezone`, and `ClassSession.timezone` being present in the target DB.
- `add_wave2_client_notes_and_cancellation_window.sql` was required to fix production HQ loading after the dashboard started reading `Studio.nonRefundableCancellationHours`.
- `add_automation_segment_targeting.sql` is required before automations can target saved audience segments.
- `add_multi_segment_targets.sql` upgrades campaigns and automations from single-segment targeting to multi-segment targeting while backfilling existing selections.
- `add_waves5_6_7_foundation.sql` is the shared schema foundation for Wave 5 core, Wave 6 commerce/payments, and Wave 7 forms.
- `add_store_custom_products_and_embed_offers.sql` adds studio-owned product support plus per-product booking add-on fields.
- `add_wave6_7_forms_and_client_purchases.sql` adds client-signable form requests plus initiated-by attribution and fulfillment metadata for studio merch orders.
- `add_forms_contact_and_automation_links.sql` adds form contact metadata plus automation-linked form sending.
- `add_forms_template_content.sql` adds full template document content for waivers/contracts.
- `add_wave7_form_snapshots_and_soft_delete.sql` adds request snapshots plus soft delete support for templates.
- `add_studio_feature_visibility_config.sql` adds per-studio HQ-controlled feature visibility.
- `add_platform_feature_visibility_config.sql` adds the HQ-wide feature visibility override layer.
- `add_social_flow_event_platform_event_id.sql` adds deduplication for Instagram/social flow webhook events.
- `add_multi_stripe_accounts.sql` adds per-location/currency connected accounts, account-scoped client Stripe customers, and stored connected-account IDs on payments/subscriptions for future refunds/cancellations.
- Production was brought up to date with the full staging SQL list on 2026-04-27 before merging `staging` into `main`.
