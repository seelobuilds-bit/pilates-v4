# Overall QA Overview - 2026-05-20

Project: Pilates v4 / The Current  
Branch reviewed: `staging`  
Reviewed code release head: `8a7bd9e6` - `Add HQ multi-stripe access gate`
Documentation commit may sit above the reviewed code head on `staging`.
Canonical staging URL: `https://staging.thecurrent.app`  
Production/main status: not touched by this QA pass

## Executive Summary

Staging is in strong release-candidate shape for the web/platform scope. The latest reviewed code head is deployed, GitHub checks are green, the staging database has the newest additive SQL for HQ-controlled multi-Stripe access, and fresh local verification on 2026-05-20 passed typecheck, lint, production build, staging SQL/RLS, public smoke, SQL rollout coverage, multi-Stripe routing, and iOS native workflow guards.

The main remaining risk is not hidden code work; it is manual sign-off, production approval, provider dashboards, real migration data, real production SQL/env verification, and device/provider QA. The new HQ multi-Stripe toggle is now included in staging and should be manually checked before merging to main because it controls which studios can use multiple Stripe accounts and currencies.

## Current Health Snapshot

| Area | Status | Evidence / Notes |
| --- | --- | --- |
| Branch | PASS | `git status --short --branch` shows `## staging...origin/staging`. |
| Worktree | PASS/PARTIAL | No tracked local changes before this docs pass; unrelated untracked `figma-instagram-grid.js` remains untouched. |
| Reviewed code commit | PASS | `8a7bd9e6` - `Add HQ multi-stripe access gate`. |
| GitHub CI | PASS | Latest `staging` head has successful `CI`, `Reporting Smoke`, and `iOS Native Smoke` from 2026-05-19. |
| Vercel staging | PASS | `https://staging.thecurrent.app` returns HTTP 200 and serves deployment `dpl_Hnd8tgUV5mwXDNKxr7rQyhdyiEd4`. |
| PR #184 | READY/PENDING APPROVAL | `staging` -> `main`, draft, open, mergeable, all checks green. Needs deliberate undraft/approval. |
| Main delta | PASS/PROMOTION READY | `origin/main...origin/staging` shows main has no unique commits and staging is ahead; re-check the exact count immediately before merge because docs-only commits may increase it. |
| TypeScript | PASS | `pnpm typecheck` passed on 2026-05-20. |
| Lint | PASS | `pnpm lint` passed on 2026-05-20. |
| Staging SQL/RLS | PASS | `SQL_RLS_DATABASE_URL="$SUPABASE_STAGING_DIRECT_URL" pnpm db:verify:sql-rls` passed: 26 SQL files, 119 public tables, 0 disabled RLS tables, 0 flagged anon/authenticated grants. |
| Public smoke | PASS | `TEST_BASE_URL=https://staging.thecurrent.app pnpm test:smoke` passed. |
| Multi-Stripe routing | PASS | `pnpm test:multi-stripe-routing` passed with HQ entitlement guard coverage. |
| SQL rollout coverage | PASS | `pnpm test:sql-rollout-coverage` passed. |
| iOS native workflow guard | PASS | `pnpm test:ios-native-workflow` passed. |
| Production build | PASS | `pnpm build` passed on 2026-05-20. |

## Recently Completed Work Since The Prior Handoff

### HQ Multi-Stripe Access Gate

Implemented and deployed on staging at commit `8a7bd9e6`.

Completed:

- Added `Studio.multiStripeAccountsAllowed`.
- Added additive SQL `prisma/sql/add_multi_stripe_accounts_allowed.sql`.
- Backfilled staging so studios that already had `multiStripeAccountsEnabled=true` remain allowed.
- Added HQ **Payment Access** card on the studio detail page.
- Owner multi-account APIs now reject access unless HQ enables the studio.
- Payment routing now requires both `multiStripeAccountsAllowed=true` and `multiStripeAccountsEnabled=true`.
- When permission is off, the studio routes through the single legacy Stripe account and studio currency.
- Onboarding manifest and release brief now expose HQ multi-Stripe access status.
- Staging DB was updated and verified.

Manual QA needed:

- In HQ, open a multi-location studio and confirm **Payment Access** shows allowed/restricted correctly.
- Toggle a non-launch/test studio off and confirm the routing mode reads single account/currency.
- Toggle a test studio on and confirm onboarding payment readiness still shows accounts.
- Confirm studio owners without the entitlement cannot create/manage additional account records.
- Confirm launch/demo multi-currency studio remains allowed and active.

### Platform Completion Handoff Docs

Completed:

- `docs/platform-completion-handoff-2026-05-19.md`
- `docs/platform-manual-qa-runbook-2026-05-19.md`

These remain the detailed runbook source, but this 2026-05-20 overview supersedes the branch/check status and adds the HQ multi-Stripe entitlement work.

## QA Coverage By Area

### Branch, Deployment, And CI

Status: PASS

Evidence:

- Branch synced with `origin/staging`.
- Latest reviewed code head deployed to Vercel.
- GitHub `CI`, `Reporting Smoke`, and `iOS Native Smoke` are green.
- PR #184 is mergeable and has green checks.

Manual QA still needed:

- Product owner approval to undraft/merge PR #184.
- Confirm no team member has parallel production/main work pending.

### Database, SQL, And RLS

Status: PASS for staging, PENDING for production.

Evidence:

- Staging SQL/RLS verifier passes with the new 26-file SQL set.
- `multiStripeAccountsAllowed` exists in staging.
- `current-demo-admin` currently has `multiStripeAccountsAllowed=true` and `multiStripeAccountsEnabled=true`.

Manual QA still needed:

- Production SQL approval.
- Production direct DB URL/access.
- Apply required production SQL only after approval.
- Run SQL/RLS verifier against production after SQL rollout and before production deploy.

### HQ Admin

Status: PASS/PARTIAL

Completed:

- Studio list/detail routes exist.
- Onboarding manifest and app package readiness exist.
- Feature Visibility exists for major modules.
- New Payment Access gate exists for multi-Stripe access.
- HQ onboarding payment readiness shows multi-account state, default currency, account count, account label/location/currency/readiness.

Manual QA needed:

- HQ browser sweep: dashboard, studios list, studio detail, settings, feature visibility, Payment Access, onboarding manifest.
- Confirm Payment Access saves and reloads correctly.
- Confirm restricted studios are restricted to one account/currency.
- Confirm enabled studios retain multi-location/multi-currency readiness.

### Owner Studio Portal

Status: PASS/PARTIAL

Completed/covered:

- Owner dashboard, schedule, clients, reports, store, marketing, forms, inbox, settings, and payments have automated and prior staging coverage.
- Feature-gated modules have broad regression coverage.
- Studio settings single-account Stripe panel exists.
- Multi-account APIs exist, now gated by HQ entitlement.

Manual QA needed:

- Full owner browser sweep with current staging deployment.
- Confirm no console/page errors.
- Confirm owner cannot access multi-account controls/API behavior unless HQ permits it.
- Confirm settings and payments pages still work for single-account studios.

### Teacher Portal

Status: PASS/PARTIAL

Completed/covered:

- Teacher dashboard, schedule, client profile, notes permissions, inbox, reports, class flows, and social feature visibility have prior staging/local coverage.
- Teacher schedule hydration fixes and browser QA were previously recorded.

Manual QA needed:

- Full teacher browser sweep with current staging deployment.
- Confirm teacher cannot see owner-only data.
- Confirm feature visibility hides disabled modules.
- Confirm class details, client alerts, notes, inbox, reports, and class flows behave with real staging data.

### Client/Public Account

Status: PASS/PARTIAL

Completed/covered:

- Public booking, embedded booking, public account, orders, vault, profile, and protected route behavior have prior staging/local coverage.
- Store order line items and currency display were fixed and verified.

Manual QA needed:

- Client login and account browser sweep.
- Confirm orders, bookings, subscriptions, inbox, vault, support/privacy/terms/deletion links.
- Confirm clients cannot access owner/teacher/HQ routes.

### Booking, Payments, Stripe, And Currency

Status: PASS for staging/test mode, PENDING for production/live accounts.

Completed/covered:

- GBP/EUR connected accounts on staging.
- Booking PaymentIntents routed to expected connected accounts.
- Payment confirmations.
- Refund webhooks.
- Failed payment path.
- Recurring subscription booking.
- Manual card-on-file charges.
- Non-refundable cancellation.
- Store Checkout success/expiry.
- Account-scoped Stripe customers.
- Multi-Stripe routing tests including new HQ entitlement behavior.

Manual QA needed:

- Browser repeat of GBP/EUR booking on current staging deployment.
- HQ Payment Access toggle validation.
- Confirm restricted studios ignore existing multi-account records and route to the primary account/currency.
- Stripe dashboard inspection for account/currency correctness.
- Production/live Stripe account verification after approval.

### Store And Commerce

Status: PASS/PARTIAL

Completed/covered:

- Product lifecycle.
- Public store.
- Store Checkout success/expiry.
- Inventory/reservations.
- Order fulfillment state.
- Product image rendering fix.
- Account order line items.
- Store revenue reporting.

Manual QA needed:

- Owner store browser polish.
- Public store checkout browser path with current deployment.
- Refund/store order reconciliation spot-check.
- Production Stripe/provider review before live payments.

### Forms, Waivers, Evidence, And Storage

Status: PASS/PARTIAL

Completed/covered:

- Templates, public signing, required fields, immutable snapshots.
- Evidence JSON/PDF export.
- Private Supabase storage path.
- Signed-copy delivery.
- Audit events.
- Abuse/security tests.

Manual QA needed:

- Legal/policy review.
- Real content review.
- Production storage/provider verification after approval.
- Confirm signed copy and evidence artifacts in real inbox/storage.

### Marketing, Inbox, Automations, And Resend

Status: PASS/PARTIAL

Completed/covered:

- Campaign editor.
- Templates.
- Test-send.
- Reachability and consent filtering.
- Automation review logic.
- Inbound signed webhook stop behavior.
- Resend delivery to approved staging inboxes.

Manual QA needed:

- True mailbox-to-Resend body-fetch behavior if launch-critical.
- Full browser review of campaign compose/templates/segments/automations.
- No real campaign blasts until legal/ops approval.

### Instagram And Social

Status: PARTIAL/BLOCKED BY PROVIDER ACCESS

Completed/covered:

- Provider status ready on staging.
- OAuth-start URL generation.
- Staging callback shape.
- Webhook challenge.
- Invalid signed webhook rejection.
- QStash/social hooks config present.

Manual QA needed:

- Meta dashboard redirect confirmation.
- Real OAuth completion.
- Real provider webhook delivery.
- Auto-DM/manual message flow.
- Revoked token and permission failure checks.

### Reporting And Analytics

Status: PASS/PARTIAL

Completed/covered:

- Large reporting logic suite.
- Revenue, location, currency, retention, drilldowns, teacher, marketing, social, vault, class-flow, website analytics, leaderboards, and mobile reporting.
- GBP/EUR currency separation and store revenue attribution were previously verified.
- GitHub Reporting Smoke is green on the latest reviewed code head.

Manual QA needed:

- Fresh authenticated owner/teacher reporting browser pass.
- Confirm drilldowns and currency/location filters with known current staging data.

### Mobile, Native, And App Release

Status: PASS/PARTIAL/FUTURE

Completed/covered:

- Mobile API smoke in prior staging pass.
- Native workflow guard green.
- GitHub iOS Native Smoke green.
- React Native/Swift config paths have coverage.

Manual QA needed:

- EAS builds.
- Physical iOS/Android testing.
- Push delivery.
- TestFlight/private distribution.
- Swift physical-device testing if in scope.

### Migration And Client Data Import

Status: NOT STARTED / NEEDS NEW GOAL

Completed/covered:

- Migration/onboarding tracking exists in HQ.
- Manifest/app-package readiness exists.
- Prior prompt was prepared for LegitFit CSV import work.

Manual/work still needed:

- Real LegitFit export files.
- CSV schema mapping.
- Dry-run import.
- Reconciliation report.
- Client/staff/class/payment/member spot checks.
- Cutover plan and rollback plan.

## High-Risk Items Before Main Merge

1. Production SQL must include `multiStripeAccountsAllowed` before production code reads it.
2. PR #184 is still draft and needs explicit approval before merge.
3. Production env and DB have not been verified in this pass.
4. Production live Stripe accounts have not been tested.
5. Migration/import work is not complete and should not be assumed complete by this merge.
6. Provider dashboard items remain partial: Instagram real OAuth/webhooks, Resend true inbound mailbox behavior, Twilio/TikTok if in scope.
7. Physical mobile/device QA remains future unless launch scope changes.

## Recommended Manual QA Order

1. HQ Payment Access toggle and onboarding readiness.
2. Owner settings/payments/reporting/store/forms sweep.
3. GBP/EUR booking payment routing spot-check.
4. Single-account restricted studio payment behavior.
5. Teacher role sweep.
6. Client public/account sweep.
7. Reporting owner/teacher authenticated check.
8. Forms evidence/inbox check.
9. Provider checks if launch-critical.
10. Main merge approval and production SQL/deploy plan.
