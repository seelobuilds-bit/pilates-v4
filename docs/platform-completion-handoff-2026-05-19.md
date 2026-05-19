# Platform Completion Handoff - 2026-05-19

Project: Pilates v4 / The Current
Branch checked: `staging`
Staging URL: `https://staging.thecurrent.app`
Production/main status: not touched in this pass

## Executive Summary

Staging is in strong launch-candidate shape for the scoped web/platform surface. The current branch is synced with `origin/staging`, the deployed staging alias is live, the current staging head has green GitHub checks, and the fresh local health pass on 2026-05-19 passed build, lint, typecheck, SQL/RLS, smoke, reporting logic, and iOS workflow guard checks.

The platform-completion goal should remain closed for now as a delivery phase, not because every possible launch item is complete. The remaining work is mostly approval, external-provider, real-data, production, and physical-device QA. Those items need a new goal with clear ownership and access.

## Current Branch And Health Snapshot

| Area | Result | Evidence |
| --- | --- | --- |
| Current branch | PASS | `git branch --show-current` returned `staging`. |
| Remote sync | PASS | `git fetch origin staging` then `git rev-list --left-right --count staging...origin/staging` returned `0 0`. |
| Tracked worktree | PASS | `git status --short --branch` shows `## staging...origin/staging`; the only untracked item is `figma-instagram-grid.js`, which is unrelated and was left untouched. |
| Current commit | PASS | `0e352365ffb07aba41f9eeb9d2b338b034262fb7` - `Clarify staging env pull evidence`. |
| GitHub checks | PASS | Latest `staging` head has successful `CI`, `Reporting Smoke`, and `iOS Native Smoke` runs from 2026-05-16. |
| Staging alias | PASS | `curl -I -L https://staging.thecurrent.app` returned HTTP 200 on 2026-05-19. |
| Vercel deployment | PASS | Staging response referenced deployment `dpl_BnNFh1PQpZQ8egrTMG1UAHCg2KQF`; `vercel ls --scope soulflow` lists `https://pilates-v4-d2kvgj0r9-soulflow.vercel.app` first. |
| Public smoke | PASS | `TEST_BASE_URL=https://staging.thecurrent.app pnpm test:smoke` passed landing, login, book-demo, demo-store, and protected debug Stripe endpoint checks. |
| TypeScript | PASS | `pnpm typecheck` passed. |
| Lint | PASS | `pnpm lint` passed. |
| Production build | PASS | `pnpm build` passed. |
| SQL/RLS | PASS | `pnpm db:verify:sql-rls` passed with 25 standalone SQL files checked, 119 public tables checked, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. |
| Reporting smoke | PASS/PARTIAL | `TEST_BASE_URL=https://staging.thecurrent.app pnpm test:smoke:reporting` passed the reporting logic suite. Its live authenticated tail skipped 24 checks because owner/teacher cookies were not present in this shell. |
| iOS workflow guard | PASS | `pnpm test:ios-native-workflow` passed. |
| Provider preflight report | BLOCKED BY DESIGN | `pnpm qa:provider-preflight:report` still reports 13/13 blocked categories because it is strict env/evidence-flag driven. This is a blocker manifest, not a new runtime regression. |
| Whitespace | PASS | `git diff --check` passed. |

## Completed And Verified

### Branch, PR, And Deployment

- PR #185 is merged into `staging`.
- PR #184 remains open for `staging` -> `main`; it was not merged or modified.
- `main` and production were not touched.
- `staging` is fully up to date with `origin/staging`.
- Current staging deployment is live at `https://staging.thecurrent.app`.

### Web Platform Health

- Typecheck, lint, and production build pass locally.
- Core public staging smoke passes.
- GitHub CI, Reporting Smoke, and iOS Native Smoke are green on the current staging head.
- The current route tree builds successfully.

### Database And Security

- Staging SQL/RLS readiness verifier passes.
- Public-table RLS coverage is clean in the verifier output.
- No production SQL/RLS was run.
- Debug Stripe endpoint remains protected in smoke checks.

### Authenticated Role And Product Surfaces

Previously completed staging evidence covers:

- Owner/studio routes and APIs.
- Teacher routes and APIs.
- Client/public account routes.
- HQ routes and APIs.
- Public booking and embedded booking/vault surfaces.
- Demo feature visibility and feature-gated surfaces.
- Mobile API role smoke for owner, teacher, and client.

Fresh 2026-05-19 note: the reporting command could not rerun live authenticated browser/API checks because this shell had no owner/teacher cookies. That should be repeated manually or with refreshed env cookies before production sign-off.

### Stripe, Payments, And Commerce

Previously completed staging test-mode certification covers:

- Dual connected accounts for GBP and EUR.
- GBP and EUR booking payments.
- Payment confirmation and webhook reconciliation.
- Full refunds.
- Failed payment path.
- Recurring subscription booking path.
- Manual/card-on-file charge path.
- Non-refundable cancellation path.
- Store Checkout success and expiry.
- Account-scoped Stripe customer separation.
- Reporting attribution by account/currency.

Production/live Stripe account validation remains separate and unapproved.

### Store

Completed staging and automated coverage includes:

- Store dashboard logic.
- Product inventory and reservation tests.
- Checkout reconciliation.
- Store order status/fulfillment logic.
- Public account order history showing product, quantity, currency, and payment status.
- Owner store view showing paid QA order and revenue.

Remaining store work is manual presentation/polish review and production payment/provider review.

### Forms, Waivers, Evidence, And Storage

Completed staging and automated coverage includes:

- Form template lifecycle.
- Public signing.
- Required field validation.
- Signed evidence hash.
- JSON/PDF evidence export.
- Private Supabase PDF artifact storage in `uploads-private`.
- Signed-copy email delivery to approved inbox.
- Audit events for sent/opened/signed/stored/signed-copy/export.
- Public request security and evidence verifier coverage.

Remaining work is production legal/policy review and production storage/provider verification.

### Resend Email And Inbound Reply Handling

Completed staging evidence includes:

- `notify.thecurrent.app` verified.
- Approved-inbox delivery to `charlie@thecurrent.app`.
- Approved-inbox delivery to `seelobuilds@gmail.com`.
- Marketing test-send without campaign blast mutation.
- Form request/signed-copy delivery.
- Signed inbound webhook and reply-stop behavior cancelling a pending automation job.

Remaining Resend work is true mailbox-to-Resend inbound body-fetch verification if launch-critical.

### Automation And Cron

Completed staging evidence includes:

- Cron auth rejects anonymous requests.
- Authorized cron routes return 200 for leaderboards, review-request resync, automations, social trending ingest, and social hooks.
- Automation runner processed safely with no due jobs in the latest safe pass.
- Cron route inventory is documented.

Remaining production work is scheduler/alert ownership and 24-hour monitoring approval.

### Instagram

Completed staging evidence includes:

- Instagram provider status ready.
- Webhook token configured.
- OAuth-start returns Instagram authorize URLs for studio and teacher contexts.
- Webhook verification challenge returns 200.
- Invalid signed webhook POST returns 401.
- QStash/follow-up config and trending content are present.

Remaining Instagram work is real OAuth completion, Meta dashboard allowed-redirect confirmation, provider webhook event delivery, auto-DM/manual dashboard QA, and failure-path review if Instagram is launch-critical.

### Reporting And Analytics

Completed coverage includes:

- Reporting logic smoke suite.
- Revenue, retention, drilldown, teacher, marketing, social, vault, class-flow, website analytics, leaderboard, and mobile reporting logic tests.
- Prior strict authenticated staging reporting smoke passed when owner/teacher cookies were available.
- Current unauthenticated rerun passed logic but skipped 24 live authenticated checks due missing cookies.

Remaining reporting work is a fresh manual/authenticated browser pass with owner/teacher credentials before production sign-off.

### Mobile And Native

Completed coverage includes:

- React Native typecheck/lint from prior QA.
- Mobile API smoke for owner/teacher/client from prior staging QA.
- Mobile route/auth logic.
- iOS native workflow guard passing locally and in GitHub.
- Swift package/app workflow checks through CI.

Remaining work is EAS preview builds, push delivery, Android/iPhone physical device QA, Apple/TestFlight/private distribution, and Swift physical-device QA if brought into scope.

### HQ Onboarding And App Package Prep

Completed coverage includes:

- HQ onboarding manifest/API access.
- Demo app-package artifact generation into `/tmp` in prior staging QA.
- GBP/EUR Stripe readiness included in generated app-package evidence.

Remaining work is real launch-studio onboarding data and final release package generation.

## Needs Full Manual QA

These are not ordinary local-code blockers. They need a human, credentials, provider dashboard access, real test data, or real devices.

| Area | Why manual QA is needed | Owner/team |
| --- | --- | --- |
| Authenticated staging browser sweep | Current shell does not have fresh owner/teacher/client cookies; several high-value checks are visual and role-specific. | Product QA / Engineering |
| Reporting authenticated live smoke | 2026-05-19 reporting command skipped 24 live checks without cookies. | Product QA / Engineering |
| Full owner/teacher/client workflow pass | Needs human review of actual UX, copy, layout, and end-to-end flows. | Product QA |
| Forms legal/evidence review | Legal/policy acceptance cannot be proven by automated tests alone. | Legal / Ops / Engineering |
| Resend true inbound mailbox behavior | Signed webhook passed, but true mailbox-to-Resend body fetch needs provider/dashboard/mailbox observation. | Marketing Ops / Engineering |
| Instagram real provider flow | OAuth completion, Meta redirect settings, webhook event delivery, and auto-DM behavior need dashboard/account access. | Social / Marketing Ops / Engineering |
| Migration rehearsal | No real export files or source mapping were present. | Data / Ops / Engineering |
| Real launch-studio onboarding | Demo data is validated, but real studio details/assets/users/pricing need sign-off. | Ops / Launch team |
| Production go-live | Requires explicit production approvals, production DB/env access, smoke scope, and monitoring plan. | Engineering lead / Product owner |
| Mobile physical QA | API/native logic is covered, but app builds, push, and physical devices were skipped/future. | Mobile QA / Engineering |
| Twilio/SMS | SMS provider env and test numbers are not in current scope. | Marketing Ops / Engineering |
| TikTok | TikTok provider env and dashboard checks are not in current scope. | Social / Marketing Ops |

See `docs/platform-manual-qa-runbook-2026-05-19.md` for concrete manual QA steps.

## Remaining Work Before Main/Production

### Approval And Access

- Explicit approval to touch production.
- Explicit approval to run production SQL/RLS.
- Production DB URL/access.
- Production environment variable verification.
- Explicit approval to deploy production.
- Explicit approval to run production smoke.
- 24-hour monitoring owner and process.
- Explicit approval to merge or update PR #184 / `main`.

### Data

- Real migration export files.
- Source-to-target migration mapping.
- Real launch-studio onboarding data.
- Final launch studio users, locations, pricing, assets, provider accounts, and copy.

### Provider/Manual

- Instagram real OAuth completion and Meta dashboard verification if launch-critical.
- Instagram provider webhook event delivery and auto-DM/manual dashboard QA if launch-critical.
- Resend true inbound mailbox-to-body-fetch verification if launch-critical.
- Legal review for forms/evidence/marketing consent wording.
- Manual visual QA for core user journeys.

### Future/Skipped Unless Re-scoped

- TikTok social/shop.
- Twilio SMS send/reply/STOP.
- Expo/EAS mobile preview builds.
- Push notification device QA.
- Apple/TestFlight/private distribution.
- Swift physical-device QA.

## Suggested Next Goal

Recommended next goal:

> Execute production-readiness and manual-provider QA for Pilates v4 from current `staging`, using the 2026-05-19 handoff docs as the source of truth, and do not touch production/main until explicit approvals and access are provided.

Useful sub-goals:

1. Manual staging QA and visual sign-off.
2. Provider QA sign-off for Resend and Instagram.
3. Migration rehearsal with real export files.
4. Production approval, deploy, smoke, and 24-hour monitoring.
5. Mobile/device/private-release QA if the mobile apps are in launch scope.

## Source Documents

- `docs/platform-manual-qa-runbook-2026-05-19.md`
- `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md`
- `docs/platform-completion-audit.md`
- `docs/sign-off-report.md`
- `docs/current-software-qa-matrix.md`
- `docs/dual-location-gbp-eur-stripe-qa-runbook.md`
- `docs/platform-completion-local-qa-evidence-2026-05-14.md`
