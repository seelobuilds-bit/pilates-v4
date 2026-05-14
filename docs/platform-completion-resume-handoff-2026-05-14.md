# Platform Completion Resume Handoff

Generated: 2026-05-14, Europe/Dublin

This report is a plain-English handoff for resuming the paused platform-completion goal. It reflects the repo and PR state after the staging-only SQL fix was applied.

Latest detailed local QA evidence is captured in `docs/platform-completion-local-qa-evidence-2026-05-14.md`.

## Executive Summary

The platform-completion work is paused, not complete. The main integration branch is `codex/platform-completion-integration`, which is PR #185 into `staging`.

The immediate SQL blocker has been fixed on staging only. The staging database now has the three missing SQL additions, including `PlatformSetting.demoFeatureVisibilityConfig`, so the earlier Prisma `P2022` preview error should be resolved.

PR #185 is still not merged. It remains a draft PR from `codex/platform-completion-integration` to `staging`. Its earlier GitHub checks were green, but the latest GitHub Actions attempt did not start because GitHub reported failed account payments or a spending-limit issue. Fix billing and rerun PR #185 `quality` plus iOS Native Smoke before any merge decision. The Vercel preview path and core unauthenticated smoke test have passed.

Production was not touched. `main` should still not be touched until staging is fully validated with authenticated role QA, provider QA, real-device QA, dual-location Stripe QA, and final production approval.

## Current Repo State

- Current branch: `codex/platform-completion-integration`
- Current commit: verify with `git rev-parse HEAD` after pulling `origin/codex/platform-completion-integration`
- Current PR: #185, `codex/platform-completion-integration` -> `staging`
- PR #185 status: open draft, merge state clean; latest GitHub Actions jobs are blocked by account billing/spending-limit and must be rerun
- PR #184: `staging` -> `main`, open draft, green but should not be merged yet
- Local tracked worktree: clean at latest pushed handoff checkpoint
- Untracked unrelated file: `figma-instagram-grid.js`
- This report file is intentionally maintained as the current resume handoff

## Staging SQL Fix Completed

The following files were applied to the staging Supabase database only:

1. `prisma/sql/add_demo_feature_visibility_config.sql`
2. `prisma/sql/add_client_marketing_consent.sql`
3. `prisma/sql/add_client_form_audit_events.sql`

Updated database:

- Staging Supabase project ref: `qedkwzakvnbwqpcnxtah`
- Production was not touched

Verification run after applying SQL:

- `SQL_RLS_DATABASE_URL="$SQL_RLS_DATABASE_URL" pnpm db:verify:sql-rls`: passed
- `pnpm exec prisma validate`: passed
- `pnpm test:sql-rollout-coverage`: passed

Latest staging SQL/RLS verifier result:

- Standalone SQL files checked: 25
- Public tables checked for RLS: 119
- Public tables with RLS disabled: 0
- Flagged anon/authenticated grants: 0

Expected result:

- The `PlatformSetting.demoFeatureVisibilityConfig` Prisma `P2022` error should now be fixed for PR #185 preview/staging-connected environments.

## PR #185 Preview Status

Preview URL:

https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app

Core unauthenticated smoke test passed against this preview after the staging SQL fix:

- Landing page loads: 200
- Login page loads: 200
- Book demo page loads: 200
- Demo store page loads: 200
- Debug Stripe endpoint remains protected: 404

This does not replace authenticated staging QA. It only confirms the basic preview is reachable and no longer obviously blocked by the missing SQL column.

## Branch And PR Safety Map

Important branches:

- `main`
  - Production/mainline branch.
  - Current commit: `ee64a60b003b48c09225075e1f1a4320d622b89d`
  - Do not touch until staging is fully validated.

- `staging`
  - Staging/release branch.
  - Current commit: `533c339e1747d5b86a2dd4a7285183a8b7970946`
  - PR #185 should merge here after review.
  - PR #184 later promotes this branch to `main`, but not yet.

- `codex/platform-completion-integration`
  - Active integration branch for PR #185.
  - Current commit: verify with `git rev-parse HEAD` after pulling the branch.
  - Contains the large platform-completion integration work.
  - Keep and continue from here.

Open PRs:

- PR #185: `codex/platform-completion-integration` -> `staging`
  - Purpose: integrate the large platform-completion work into staging.
  - Status: open draft, clean, checks green at the latest inspected PR head; re-run `gh pr checks 185` before any merge decision.
  - Next: authenticated preview/staging QA, then merge to staging if approved.

- PR #184: `staging` -> `main`
  - Purpose: promote staging to main.
  - Status: open draft, green, but older than PR #185.
  - Next: do not merge until PR #185 is merged into staging and staging is revalidated.

Separate branches not part of PR #185:

- `codex/preview-homepage`
  - Separate homepage preview work.
  - Has its own worktree at `/Users/charlie/Development/pilates-v4-preview`.
  - Do not touch or merge into PR #185 without explicit approval.

- `feature/nyp-custom-embed-theme`
  - Separate custom embed theme work.
  - Do not touch or merge into PR #185 without explicit approval.

Local platform-completion cluster branches:

- All local `codex/platform-completion-*` cluster branches are merged into `codex/platform-completion-integration`.
- They are historical/bookkeeping branches now.
- Do not delete them without explicit approval.

Worktrees:

- `/Users/charlie/Development/pilates-v4`
  - Branch: `codex/platform-completion-integration`
  - Main active worktree.

- `/Users/charlie/Development/pilates-v4-preview`
  - Branch: `codex/preview-homepage`
  - Separate homepage preview worktree.

- `/Users/charlie/Development/pilates-v4-prod-hotfix`
  - Branch: `main`
  - Production/main worktree.
  - Do not touch during staging work.

## What Has Been Done In The Current Goal

Completed or materially advanced:

- Created/integrated PR #185 from the platform-completion branch into `staging`.
- Integrated multiple cluster branches into the platform-completion branch.
- Expanded feature gate coverage across web, mobile, route/API, demo visibility, and dashboard surfaces.
- Added demo-specific feature visibility controls.
- Hardened booking flow configuration, vault embed visibility, cancellation policy behavior, waitlist notification behavior, credit booking behavior, and schedule date/timezone logic.
- Improved structured client notes, client profile commerce display, client communications thread behavior, teacher inbox gating, and support widget spacing.
- Expanded forms/waiver evidence, PDF export, audit-event tracking, and public form safety coverage.
- Added marketing template/editor/test-send/consent/reachability improvements and opt-out behavior.
- Hardened review automation, moderation, Growth Academy support/event registration, and stop-on-reply/stop-on-booking automation logic.
- Improved store inventory editing, stock reservation, product archiving, fulfillment, public Stripe checkout, booking add-ons, and store revenue reporting.
- Improved multi-Stripe routing logic, account-scoped Stripe customers, currency minor-unit handling, and reporting location/currency filters.
- Added report drilldowns, performance timings, refund mode controls, store revenue inclusion, leaderboard contrast/order fixes, and date range fixes.
- Improved React Native route gates, mobile store handoff, mobile marketing segment parity, mobile invoice gates, mobile credit booking actions, and compliance links.
- Improved Swift feature-gated navigation, bootstrap defaults, profile/compliance links, and iOS native CI smoke.
- Added provider QA preflight and platform completion audit coverage.
- Applied pending staging-only SQL.
- Verified staging SQL/RLS readiness after SQL application.
- Verified basic PR #185 preview smoke after SQL application.

## What Is Still Required To Complete The Current Goal

The current goal is still not complete. Remaining work is mostly validation, provider setup, staging QA, and production readiness.

### 1. PR #185 Preview QA

Status: ready for Codex and human QA.

Done means:

- PR #185 preview loads without Prisma/runtime errors.
- HQ, owner, teacher, client, demo, public booking, forms, store, reports, onboarding, and feature visibility surfaces are inspected.
- No blocking preview errors remain.

### 2. Merge PR #185 Into Staging

Status: ready after preview QA and approval.

Done means:

- PR #185 remains green.
- Preview QA passes.
- Human approval is given.
- PR #185 is merged into `staging`.

Do not merge to `main` yet.

### 3. Authenticated Staging QA

Status: needs staging accounts/credentials.

Done means:

- HQ admin login works.
- Owner login works.
- Teacher login works.
- Client login works.
- Demo account checks pass.
- Mobile web and embed routes work.
- Direct disabled routes/API surfaces are blocked.
- Feature visibility behaves correctly for global, studio, and demo settings.

### 4. Studio Onboarding QA

Status: ready after PR #185 merges to staging.

Done means:

- A real test studio shell can be created.
- Owner setup works.
- Locations, teachers, classes, branding, typography, feature settings, onboarding checklist, and manifest/app artifacts can be validated.
- Missing provider/setup requirements are obvious.

### 5. Dual-Location GBP/EUR Stripe QA

Status: needs Stripe connected test accounts and staging QA.

Done means:

- Northern Ireland location routes to GBP connected account.
- Ireland location routes to EUR connected account.
- Booking, manual charge, store checkout where applicable, subscription, failed payment, cancellation, and refund all use the correct account and currency.
- Webhooks reconcile the correct connected account.
- Reports separate location and currency correctly.
- No GBP/EUR totals are silently mixed.

### 6. Stripe Payments, Webhooks, Refunds, Subscriptions

Status: needs provider credentials and test accounts.

Done means:

- Real Stripe test-mode payments succeed on staging.
- Failed payments are recorded correctly.
- Refunds reconcile correctly.
- Subscription invoice/payment events reconcile correctly.
- Connected account webhooks work.
- Original payment account/currency is used for refunds/cancellations.

### 7. Resend Email QA

Status: needs provider credentials/domain/inboxes.

Done means:

- Real email sends from staging.
- Sender fallback works as `subdomain@notify.thecurrent.app`.
- Verified custom domain is used only when verified.
- Inbound replies route correctly.
- Signed form resend delivers the correct signed PDF/evidence copy.

### 8. Twilio SMS QA

Status: needs Twilio staging credentials and test phone numbers.

Done means:

- Real SMS sends.
- Inbound replies arrive and attach to the right client/thread.
- STOP opt-out clears SMS marketing consent.
- Waitlist/cancellation SMS flows work.
- Reply-sensitive automations stop future sends.

### 9. Social Provider QA

Status: needs Instagram/TikTok credentials and dashboard setup.

Done means:

- OAuth works.
- Provider webhooks work.
- Auto-DM/AI replies behave safely.
- Inspiration/social flows route and fail gracefully.

### 10. Mobile Real-Device QA

Status: needs physical devices/build access.

Done means:

- React Native owner, teacher, and client flows work on real iPhone and Android devices.
- Push/deep links route correctly.
- Feature-disabled modules disappear.
- Branding, typography, support/privacy/terms/account deletion links work.

### 11. Swift/iOS Private Release QA

Status: needs Apple/TestFlight/private distribution setup.

Done means:

- Swift app builds and runs.
- Real bootstrap data appears.
- Owner/teacher/client paths work or safely hand off.
- No release-facing preview/static data remains.
- Private app compliance checklist is complete.

### 12. Production Readiness

Status: blocked until staging/provider/device QA is complete.

Done means:

- Staging is green.
- PR #185 is merged into staging.
- Staging SQL/RLS verified.
- Provider QA completed.
- Real-device QA completed.
- PR #184 is updated/rechecked.
- Explicit approval exists to promote staging to main.

### 13. Production Smoke And Log Monitoring

Status: blocked.

Done means:

- Production SQL/RLS is verified before production deploy.
- Main is deployed only after approval.
- Production smoke covers homepage, login roles, booking payment, forms, store, marketing, inbox, reports, feature toggles, mobile bootstrap, Stripe webhook, Resend delivery.
- Logs/providers are monitored for 24 hours.

## Studio Onboarding Readiness

Basic studio shell onboarding is possible now on `main`, but full real-studio onboarding is safer on staging after PR #185 is merged and validated.

Ready now on `main`:

- Create a basic studio shell.
- Create owner setup.
- Track country and migration source.
- Basic onboarding config and manifest foundations.

Ready in PR #185 / after merge to staging:

- Stronger feature visibility and demo visibility controls.
- Stronger onboarding/app artifact readiness.
- Better mobile/native handoff links.
- Better reporting, store, forms, marketing, and QA docs around onboarding.

Still manual:

- Competitor data import.
- Client/member mapping.
- Credits/class packs/memberships.
- Subscriptions.
- Historical bookings.
- Waivers/forms.
- Payment history.
- Consent/GDPR review.

No complete automated competitor importer was found. Current migration tracking supports source labels such as `MINDBODY`, `MOMENCE`, and `OTHER`, but that is tracking metadata, not a full importer.

Safest path for a real studio now:

1. Create studio shell.
2. Add owner, locations, teachers, and classes manually.
3. Configure branding/settings.
4. Review real export files.
5. Build a focused import/mapping plan from those files.
6. Do not enable live dual-currency payments until staging Stripe QA passes.

## Dual-Location GBP/EUR Readiness

Studio scenario:

- Northern Ireland location using GBP.
- Ireland location using EUR.

Implementation status:

- Multi-Stripe account structure exists.
- Location-specific account assignment exists.
- Currency assignment exists.
- Account-scoped Stripe customer mapping exists.
- Payment routes have connected-account routing in key places.
- Refund/cancellation paths are designed to use stored account/currency.
- Reporting has location/currency filters.
- PR #185 has the latest fixes and tests.

Testing status:

- Logic/local/CI tests exist.
- Two real connected Stripe account staging QA has not been completed.
- Deployed webhook reconciliation with GBP/EUR accounts has not been completed.

Safe live today:

- No.

Minimum staging test checklist before live use:

- Follow `docs/dual-location-gbp-eur-stripe-qa-runbook.md` as the source checklist.
- Create NI and Ireland locations.
- Create GBP and EUR Stripe connected test accounts.
- Assign NI location to GBP account.
- Assign Ireland location to EUR account.
- Confirm charges enabled for both accounts in test mode.
- Book NI class and confirm GBP payment on GBP account.
- Book Ireland class and confirm EUR payment on EUR account.
- Confirm client has separate Stripe customer mappings per connected account.
- Run manual charge in GBP.
- Run manual charge in EUR.
- Run subscription test in GBP.
- Run subscription test in EUR.
- Run failed payment for each currency/account.
- Refund each payment and confirm original account/currency is used.
- Test cancellation inside and outside non-refundable windows.
- Test store checkout where location/currency applies.
- Confirm webhooks reconcile success, failure, refund, subscription, checkout completion, checkout expiration.
- Confirm reporting filters by NI, Ireland, GBP, EUR.
- Confirm combined reports do not silently mix currencies.
- Confirm dashboard totals match drilldowns.

## Known Blockers

Resolved:

- Staging missing `PlatformSetting.demoFeatureVisibilityConfig`: resolved by staging SQL.
- Staging missing marketing consent columns/indexes: resolved by staging SQL.
- Staging missing `ClientFormAuditEvent`: resolved by staging SQL.

Still blocked:

- Authenticated staging credentials.
- Stripe connected test accounts and webhook setup.
- Resend staging domain/inbound setup.
- Twilio staging credentials/test numbers.
- Instagram/TikTok credentials.
- Expo/mobile push/provider credentials.
- Real iPhone/Android QA.
- Swift/TestFlight/private release setup.
- Production approval and production SQL/RLS verification.

## Future Goals Not Required To Unblock Current Goal

These should become separate future goals or projects:

- Real studio onboarding plus dual-location GBP/EUR Stripe launch, covering the Northern Ireland GBP location, Ireland EUR location, two connected Stripe accounts, account-scoped customers, booking/store/manual/subscription payment routing, refunds/cancellations, webhook reconciliation, and reporting separation.
- Competitor import/migration system.
- Mindbody/Momence/LegitFit import tooling.
- Automated CSV/XLSX client/member mapping.
- Subscription/payment migration tooling.
- Productized studio onboarding wizard.
- Staff-facing onboarding checklist and migration dashboard.
- Private mobile app release automation.
- App Store / Play Store workflow automation.
- Production monitoring dashboards.
- Formal operational runbooks.
- Deeper Instagram/TikTok/social provider integration.
- TikTok Shop affiliate/order/sync validation.
- Homepage preview branch cleanup/review.
- NYP custom embed theme review/merge plan.

## Can The Goal Be Resumed Safely?

Yes, the current goal can be resumed without the previous SQL blocker. The staging SQL verifier passes, Prisma schema validates, SQL rollout coverage passes, and the PR #185 preview passes a core unauthenticated smoke test.

However, resuming the goal will still encounter external blockers unless the required credentials/accounts/devices are provided. The goal can continue through PR #185 preview QA, staging merge preparation, and local/staging tests. Full completion still depends on provider and human QA.

Recommended resume scope:

- Resume with staging-only work.
- Do not touch production.
- Do not merge PR #184.
- Do not deploy production.
- Do not delete branches/worktrees/files.
- Focus first on PR #185 preview QA and merge-to-staging readiness.

## Suggested Next Goal Prompt

Use this prompt to resume work:

```text
/goal Resume platform completion from PR #185 after staging SQL fix.

Repo: /Users/charlie/Development/pilates-v4
Current branch: codex/platform-completion-integration
Current PR: #185, codex/platform-completion-integration -> staging
Current commit: run `git rev-parse HEAD` after pulling `origin/codex/platform-completion-integration`

Do not touch production.
Do not merge PR #184/main.
Do not delete branches, worktrees, or files.
Do not merge PR #185 until preview and staging-readiness checks pass and I explicitly approve.

Staging SQL has been applied and verified:
- prisma/sql/add_demo_feature_visibility_config.sql
- prisma/sql/add_client_marketing_consent.sql
- prisma/sql/add_client_form_audit_events.sql

Latest checks after SQL:
- SQL/RLS verifier passed against staging
- Prisma validate passed
- SQL rollout coverage passed
- Earlier PR #185 GitHub `quality`, Vercel, and iOS Native Smoke checks passed before the latest docs-only handoff updates
- Latest PR #185 GitHub Actions attempt is blocked by GitHub account billing/spending-limit before jobs start
- Before merge, fix GitHub billing, rerun PR #185 checks with `gh pr checks 185`, and run a fresh PR preview smoke
- PR #185 preview core smoke passed
- PR #185 preview anonymous owner/content/mobile protection smoke passed
- PR #185 preview public/demo route sweep passed
- Web typecheck passed
- Web lint passed
- Web production build passed
- Mobile typecheck passed
- Mobile lint passed
- Feature-gate matrix passed
- Multi-Stripe routing logic passed
- Mobile auth/push route smoke passed
- Reporting location filter, metric drilldown, and revenue summary logic passed
- Provider preflight report still shows blocked provider/device/manual evidence categories

Primary next work:
1. Re-check PR #185 state and preview.
2. Run authenticated PR preview/staging QA where credentials are available.
3. Verify HQ, owner, teacher, client, demo, public booking, forms, store, reports, onboarding, feature gates, and mobile bootstrap.
4. Prepare PR #185 merge-to-staging recommendation.
5. If approved, merge PR #185 to staging.
6. After merge, run staging QA, provider preflight, and the dual-location GBP/EUR Stripe test plan.
7. Keep all blockers documented.

Remaining blockers likely requiring human/provider action:
- Stripe connected test accounts for NI/GBP and Ireland/EUR
- Stripe webhook setup
- Resend staging delivery/inbound
- Twilio staging SMS/replies
- Instagram/TikTok credentials
- Expo/mobile device QA
- Swift/TestFlight/private iOS QA
- Production approval later

Final completion standard:
Every feature must be implemented and tested locally/CI/staging/provider/device/production where relevant, or explicitly documented as blocked with exact missing action.
```

## Immediate Next 10 Actions

1. Resume goal with the prompt above.
2. Confirm PR #185 preview still opens.
3. Run authenticated preview/staging role checks.
4. Inspect HQ feature visibility and demo visibility paths.
5. Inspect onboarding flow with a test studio shell.
6. Inspect owner/teacher/client/public booking/forms/store/reports.
7. If preview is clean, approve PR #185 merge to staging.
8. After merge, run staging QA again from the actual `staging` branch/deployment.
9. Set up Stripe connected test accounts for NI/GBP and Ireland/EUR.
10. Run the full dual-location payment/reporting QA before any live studio payments.
