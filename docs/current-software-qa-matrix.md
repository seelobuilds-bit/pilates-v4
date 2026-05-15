# Current Software QA Matrix

Date: 2026-05-14
Branch: codex/platform-completion-integration

Status meanings:

- PASS: Tested in this branch and working locally.
- PARTIAL: Some automated/local coverage passed, but not true end-to-end.
- BLOCKED: Needs credentials, external provider setup, deployed URL, real device, or human account action.
- TODO: Still needs implementation or deliberate future work.

## Continuation Blocker Map

Use `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md` as the canonical access/blocker/approval map. Its matrix separates:

- Approval-only blockers.
- Credential/account blockers.
- Provider setup blockers.
- Test data blockers.
- Device/manual QA blockers.
- Production-only blockers.
- Future-goal items that should not block the current platform-completion goal unless Charlie explicitly brings them into scope.

When staging QA continues, skip blocked rows, continue through every unblocked real staging item, and finish with one consolidated blocker report. Do not touch production, `main`, or PR #184 without explicit approval.

Minimum unblock requirements:

- PR #185 staging merge: complete. PR #185 merged into `staging` at `a4f099ff31e88a0d42d9f8260ef59fded0b2a318`.
- Staging QA: post-merge staging SQL/RLS, public booking smoke, owner/studio/reporting smoke, strict authenticated reporting smoke, HQ API smoke, authenticated owner/teacher/client mobile API smoke, manual charge, non-refundable cancellation, and hosted store Checkout success/expiry checks passed. Remaining staging QA is targeted provider/manual browser coverage. TikTok, Twilio, React Native/Expo mobile builds, push/device QA, Apple/TestFlight signing, and Swift physical QA are skipped for now.
- Dual GBP/EUR certification: staging test-mode certification passed with NI/GBP and Ireland/EUR QA locations, two charges-enabled Stripe connected test accounts, location/account/default routing, webhook endpoint/signing secret/events, deployed test payments, bookings, refunds, recurring subscriptions, manual charges, non-refundable cancellations, and webhook reconciliation.
- Production/main: explicit production approval, production SQL/RLS/env/deploy/smoke/monitoring approval, and later PR #184/main approval.

## Platform Gates And Build Health

| Area | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Prisma schema | PASS | `pnpm exec prisma validate` | Schema validates locally. Standalone SQL files still need deployment discipline because this repo does not currently use Prisma migration folders. |
| SQL/RLS verifier | PASS/PARTIAL | `SQL_RLS_DATABASE_URL="$SQL_RLS_DATABASE_URL" pnpm db:verify:sql-rls` | Staging-only SQL rollout was applied on 2026-05-14 for demo feature visibility, marketing consent, and form audit events. The read-only verifier now passes against the configured staging database with 25 standalone SQL files checked, 119 public tables checked, 0 public tables missing RLS, and 0 flagged anon/authenticated grants. Production still has not been touched or reverified for this PR. |
| SQL rollout coverage guard | PASS | `pnpm test:sql-rollout-coverage` | Static guard checks every `prisma/sql/add_*.sql` file is represented in the SQL/RLS verifier and rollout checklist, including form request versioning and signed evidence columns/indexes. |
| Provider/device QA preflight | BLOCKED/PARTIAL | `pnpm qa:provider-preflight:report`; `pnpm test:provider-preflight`; staging Instagram OAuth-start probes | With staging env/evidence flags, report-only preflight now passes core app/session. Form signed-copy delivery, live private artifact upload, and signed inbound Resend reply-stop now have staging evidence. Instagram OAuth-start reaches Instagram with the current staging callback. It still blocks production SQL/RLS, Twilio, true mailbox-to-Resend body-fetch behavior, Instagram real OAuth/webhooks, TikTok, Expo/mobile, Swift/private release, and production smoke. Strict mode remains blocked until skipped/future items are removed or satisfied. |
| Platform completion audit guard | PASS | `pnpm test:platform-audit` | Static regression checks that `docs/platform-completion-audit.md` still covers the named docs, prompt phases 1-11, required local QA gates, provider/device blockers, mobile/native codebases, package scripts, and CI workflow evidence. |
| CI launch-standard gates | PASS/PARTIAL | PR #185 `quality` workflow | CI now explicitly runs Prisma schema validation, whitespace check, feature-gate, currency, multi-Stripe, booking-flow config, vault embed, cancellation policy, schedule timezone, waitlist notification, client communications/inbox, support/Growth Academy, teacher review, form evidence/storage/audit/security, store reservation, booking add-on, mobile schedule credit booking, mobile marketing/invoice gates, provider-preflight, SQL rollout coverage, and platform-audit regressions in addition to typecheck/lint/build/reporting/mobile/store checks. Latest PR #185 `quality`, Vercel, Vercel Preview Comments, and iOS Native Smoke passed on the local QA evidence head. Provider/device/staging gates remain blocked outside CI. |
| Web TypeScript | PASS | `pnpm typecheck` | Passing after latest feature-gate fixes. |
| Web production build | PASS | `pnpm build` | Passing locally on 2026-05-14 after the staging SQL unblock. |
| Web lint | PASS | `pnpm lint` | 0 errors and 0 warnings after removing stale unused imports, helpers, and assignments from the integrated branch. |
| Git diff whitespace | PASS | `git diff --check` | Passing. |
| Cron and monitor inventory | PASS/PARTIAL | `pnpm test:cron-inventory`; staging cron auth smoke | Five cron routes are inventoried in `docs/operational-cron-inventory.md`; four are scheduled in `vercel.json`, and `/api/cron/automations` is documented as external/manual until a target scheduler is configured. Staging cron auth returned 200 for leaderboards, bounded review-request resync, and the automation runner with 0 due jobs/0 sends. Signed inbound Resend webhook reply-stop cancelled a pending follow-up. Production monitor alerts and true mailbox-to-Resend body-fetch behavior remain partial. |
| React Native typecheck | PASS | `pnpm --dir mobile typecheck` | Passed locally on 2026-05-14. |
| React Native lint | PASS | `pnpm --dir mobile lint` | Passed locally on 2026-05-14. |
| Swift package build | PASS | `swift build` | Passed after Xcode fix. |
| iOS app simulator build | PASS/PARTIAL | GitHub `iOS Native Smoke`; local `xcodebuild ... CurrentNativeApp ... iphonesimulator` | GitHub-hosted macOS CI passed the Swift package and simulator app build on PR #185. Fresh local rerun on 2026-05-14 is blocked by this Mac's CoreSimulator/Xcode platform mismatch (`CoreSimulator is out of date`; iOS 26.5 platform not installed). |
| Swift tests | PASS/PARTIAL | `swift test` | Native feature availability decoding and role tab gating now have Swift unit coverage. Device QA still pending. |

Latest local QA commands/checks that passed:

- `pnpm exec prisma validate`
- `SQL_RLS_DATABASE_URL="$SQL_RLS_DATABASE_URL" pnpm db:verify:sql-rls` passed against staging on 2026-05-14 after applying `add_demo_feature_visibility_config.sql`, `add_client_marketing_consent.sql`, and `add_client_form_audit_events.sql`.
- PR #185 merged into `staging` at `a4f099ff31e88a0d42d9f8260ef59fded0b2a318`; later staging QA/doc commits continue from that merge.
- Docs commit `bb76bc29` was pushed to `staging`; the fresh GitHub `CI` and `iOS Native Smoke` checks passed, while GitHub PR-based Reporting Smoke still fails on a localhost data-presence timeout.
- Post-merge staging SQL/RLS passed again with 25 SQL files, 119 public tables, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants.
- Post-docs-push staging SQL/RLS, public smoke, and booking/payment route-guard reruns passed against the staging alias.
- Staging smoke passed against `https://pilates-v4-git-staging-soulflow.vercel.app`.
- Public booking smoke passed with `TEST_BOOKING_SUBDOMAIN=current-demo-admin`.
- Owner flow smoke passed 6/6; studio-content smoke passed 12/12; strict authenticated reporting regression smoke against deployed staging passed 24/24 with 0 failures and 0 skips after refreshing the teacher cookie.
- Authenticated mobile API smoke passed with synthetic `current-demo-admin` owner, teacher, and client credentials: 33 passed, 0 failed, 0 skipped.
- Authenticated mobile API smoke was rerun after a staging-only demo owner/teacher credential refresh and passed 33/0/0 for owner, teacher, and client roles. Mobile builds, push, and physical-device QA remain skipped/future.
- HQ API smoke returned 200 for settings, studios, users, sales leads, leaderboards, onboarding manifest, and stripe-account APIs.
- Fresh HQ API smoke with current route names returned 200 for settings, studios, users, sales leads, leaderboards, onboarding manifest, and stripe-account APIs.
- Dual GBP/EUR Stripe test-mode staging certification passed: GBP account `acct_1TXLFIJz0l5vhl75`, EUR account `acct_1TXLFRJw6CeZq6W1`, deployed booking payments, confirmations, full refunds, and webhook reconciliation.
- Dual GBP/EUR reporting filters passed for staging QA rows. Earlier GBP/EUR probes proved both location+currency filters; after the no-refund cancellation repurpose, a fresh EUR test-mode booking fixture restored active 30-day EUR report data: PaymentIntent `pi_3TXRTxJw6CeZq6W11WAr6Qct`, booking `cmp7betes0008xhe47yajamc0`, payment `cmp7bepgk0005xhe4gsmlc28l`, account `acct_1TXLFRJw6CeZq6W1`, EUR report/location revenue `75`, and owner browser EUR view showing `€75.00`. Combined-report presentation QA passed because the owner UI exposes explicit `GBP` and `EUR` options only, with no all-currency dropdown option.
- Resend marketing test-send to approved inbox `charlie@thecurrent.app` delivered; message `4ec70ba5-9638-45af-b8b4-b0381a625ebb`.
- Signed inbound Resend webhook/reply-stop check passed: inbound message `cmp72f5jb0005rh6la6myl32g` was created and pending automation job `cmp72ekiy0005apuznmxoxy6t` was cancelled after the client reply event.
- Supabase Storage API shows public `uploads` and private `uploads-private` buckets.
- Live forms/evidence QA passed: staging form request `cmp6y98h00013rvtk5amvy9fa` was emailed, opened, signed, stored to private `uploads-private`, exported as verified JSON/PDF, and sent a delivered signed-copy email.
- Public store checkout expiry QA passed: QA product `cmp6ybj970005k0ui0i33cvau` created a GBP Stripe Checkout Session, and session expiry reconciled order `cmp6ybo6f001jrvtk0gff7z4b` to `CANCELLED` and payment `cmp6yboiz001nrvtkmtuspz5j` to `FAILED`.
- Hosted public store Checkout success QA passed: order `ORD-20260515-5N2TDL` / `cmp72o3ub0004furo0oj5p5qe` returned from Stripe Checkout and reconciled to `PROCESSING` / `paid`; payment `cmp72o47m0008furo7y05iy3q` is `SUCCEEDED` with PaymentIntent `pi_3TXNj0Jz0l5vhl7518lZsC0Y` on connected account `acct_1TXLFIJz0l5vhl75`.
- Public account and owner store browser review passed/partial: `seelobuilds@gmail.com` can log in on staging, the public Orders tab shows `ORD-20260515-5N2TDL` as `PROCESSING` for `£5.00`, and owner `/studio/store` shows `1 Pending Orders`, `£5.00 Revenue`, and the QA product. Public order details/line items and the client profile commerce tab remain manual/presentation partial.
- Booking failed-payment webhook QA passed: declined-card PaymentIntent `pi_3TXLqHJz0l5vhl750vFNKXvP` reconciled app payment `cmp6yi0n00021rvtk2g063rn6` to `FAILED` with no booking created.
- Recurring booking subscription QA originally failed on staging because Stripe invoice exposes `confirmation_secret` but no expanded `payment_intent`. The invoice-refresh/`confirmation_secret` fix now passes on the staging alias `https://pilates-v4-git-staging-soulflow.vercel.app`: PaymentIntent `pi_3TXMl5Jz0l5vhl751NxLuk46` confirmed, app booking `cmp70lq180008vs9wtqb6un3j` was created, and test subscription `sub_1TXMl4Jz0l5vhl75qXK7XkO1` was canceled after verification.
- EUR recurring subscription sample also passed on staging: PaymentIntent `pi_3TXMpvJw6CeZq6W11HooNFaB`, app payment `cmp70rzjs000fvs9wxe2fycyg`, booking `cmp70s60p000jvs9w07ayee52`, connected account `acct_1TXLFRJw6CeZq6W1`; test subscription `sub_1TXMpvJw6CeZq6W1rnAlnr4Z` was canceled after verification.
- Class pack/credit staging QA passed: 5-pack PaymentIntent `pi_3TXMrjJz0l5vhl751t1SPEB7`, app payment `cmp70uchf000vvs9w3d6rhhhk`, booking `cmp70ugkf000yvs9ws55amavv`, and credits moved 0 -> 4; credit booking `cmp70vtoa0011vs9wwcyhjfro` required no payment and moved credits 4 -> 3.
- Instagram webhook staging-safe checks passed: valid verification challenge returned 200/matched body, and invalid signed POST returned 401.
- Full automation cron plumbing passed safely: 0 pending jobs, `/api/cron/automations` returned 200 with `processed=0`, `sent=0`, `skipped=0`, and `failed=0`.
- Authenticated social provider status reports Instagram ready, TikTok missing, QStash follow-up config ready, and trending content present.
- `pnpm typecheck`
- `pnpm lint`
- `pnpm build`
- PR #185 preview core smoke on 2026-05-14: `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke` passed landing, login, book demo, demo store, and protected debug Stripe checks.
- PR #185 preview owner/content/mobile unauthenticated smoke on 2026-05-14: anonymous `/studio` and gated studio content routes redirect to login, invalid mobile bearer token is rejected, and authenticated owner/mobile checks are skipped because no `TEST_OWNER_COOKIE` or mobile role credentials are configured.
- PR #185 preview public/demo route sweep on 2026-05-14: `/`, `/login`, `/book-demo`, `/price-comparison`, policies, `/demo/schedule`, `/demo/classes`, `/demo/clients`, `/demo/marketing`, `/demo/reports`, `/demo/store`, `/demo/settings`, `/demo/vault`, `/demo/inbox`, `/demo/leaderboards`, `/demo/class-flows`, and `/demo/community` returned acceptable 200/redirect statuses.
- Draft PR #184 Vercel preview: pass
- Draft PR #184 GitHub `quality` workflow: pass
- Draft PR #184 dedicated `Reporting Smoke` workflow: latest inspected run failed on a fetch timeout after report pages loaded; local strict staging rerun with refreshed owner/teacher cookies passed 24/0/0. PR #184/main remains draft and out of scope.
- `pnpm test:feature-gates` on the integration branch: 13 feature keys, 16 dashboard route guards, 17 mobile links, 99 API route/helper checks
- `pnpm db:verify:sql-rls` on `codex/platform-completion-safety-sql-rls`
- `pnpm test:multi-stripe-routing`
- `TEST_BASE_URL=http://localhost:3100 ... pnpm test:smoke:mobile` with authenticated owner, teacher, and client credentials: 33 passed, 0 failed, 0 skipped
- Runtime feature-gate checks for global forms off, per-studio marketing off, and per-studio social off
- Instagram provider status: authenticated staging provider status reports Instagram ready and TikTok missing; studio/teacher OAuth-start returns Instagram authorize URLs with signed state and the current staging callback.
- Headless forms UI create/save typing test through `/studio/settings/forms`
- Forms lifecycle API test: template create, request send, public open, immutable snapshot after edit, valid signing, duplicate-sign block, soft-delete template while request remains readable
- Class-flow teacher contribution API test: disabled blocks teacher create, enabled allows teacher category/content create, disabled blocks again
- Marketing segments API test: preview, create two segments, campaign create/detail/edit with multiple segments, automation create/detail/edit with multiple segments and stop conditions
- Stripe local QA from launch-readiness pass: connected-account PaymentIntent, signed local success webhook, booking confirmation, refund webhook, multi-Stripe routing helper
- Native launch-readiness pass: React Native typecheck/lint, Swift build, iOS simulator build
- Native iOS CI workflow added: `.github/workflows/ios-native-smoke.yml`; `pnpm test:ios-native-workflow` verifies it triggers for PRs to both `staging` and `main` when iOS files change, and the GitHub `quality` workflow now runs that guard.
- Native iOS validation on 2026-05-13: `swift build` passed locally; GitHub-hosted `iOS Native Smoke` passed Swift package and simulator build on PR #185. Local `xcodebuild ... generic/platform=iOS Simulator` remains blocked by this Mac's out-of-date CoreSimulator/iOS platform install.
- HQ app package manifest artifact/validation pass: `pnpm onboarding:manifest -- --studioId cmmfcmhps0002iunvpv87ctds --out /tmp/current-demo-onboarding-manifest.json`
- HQ app package prep dry-run: `pnpm onboarding:apps -- --manifest releases/current-demo-admin/studio-onboarding-manifest.json --dry-run`
- Swift test pass: `swift test` in `ios-swift/CurrentNativeFoundation`
- Swift feature-gated workspace/navigation pass: `swift build` in `ios-swift/CurrentNativeFoundation`; GitHub-hosted `iOS Native Smoke` passed the CurrentNativeApp simulator build. Fresh local `xcodebuild ... CurrentNativeApp ... iphonesimulator` is blocked by the local CoreSimulator/Xcode platform mismatch.
- `pnpm test:schedule:timezone` for studio-local date filtering, Dublin DST boundaries, and invalid date-only input
- `pnpm test:cancellation:policy` for free/late/no-refund windows and credit restore/forfeit outcomes
- `pnpm test:waitlist:notifications` for waitlist email/SMS/chat reachability decisions
- `pnpm test:client-profile:communications` and `pnpm test:inbox:conversations` for profile/thread messaging behavior
- `pnpm test:client-profile:commerce` for compact booking/commerce sections, duplicate store-payment prevention, receipt/detail actions, and profile commerce currency propagation
- `pnpm test:forms:evidence` for immutable form evidence/hash/export behavior
- `pnpm test:forms:evidence-storage` for deterministic private signed-PDF artifact paths
- `pnpm test:forms:audit` for form audit event type/metadata/open-event logic
- `pnpm test:public-request-security` for same-origin public POST guards and in-memory request throttling
- `pnpm test:automation:review`, `pnpm test:teacher-reviews`, and review request cron config checks
- `pnpm test:support-conversations` and `pnpm test:growth-academy:registration`
- `pnpm test:store:inventory`, `pnpm test:store:inventory-reservations`, `pnpm test:store:checkout`, and `pnpm test:booking:add-ons`
- `pnpm test:currency` for Stripe minor-unit conversion across USD/EUR/GBP/CAD/AUD/NZD and zero-decimal JPY/KRW/VND after routing booking/subscription/webhook boundary math through the shared currency helper.
- `pnpm test:mobile-invoice-gates`, `pnpm test:mobile-marketing:segments`, and `pnpm test:smoke:mobile:auth-routing`
- React Native route parity pass: `pnpm test:smoke:mobile:auth-routing`, `pnpm test:smoke:mobile:routing`, `pnpm test:mobile-client-store`, `pnpm test:mobile-compliance-links`, `pnpm --dir mobile typecheck`, `pnpm --dir mobile lint`, and `pnpm typecheck` after adding client Plans route access, teacher Reports/Inbox tab visibility, live client Vault list/detail API wiring, native client Store listing/detail with web checkout handoff, and mobile account-deletion links that land on an explicit web deletion-request panel. GitHub `quality` now runs the mobile client Store and mobile compliance link regressions.
- Store revenue reporting pass: `pnpm test:reporting:revenue-summary`, `pnpm test:reporting:metric-drilldown`, `pnpm test:reporting:mobile-owner-series`, `pnpm test:reporting:studio-owner-metrics`, and `pnpm typecheck` after adding paid store orders to owner revenue totals, trends, mobile owner reporting, revenue drilldown rows, and net/gross refund reporting modes.
- Reporting metric drilldown pass: `pnpm test:reporting:metric-drilldown`, `pnpm test:reporting:drilldown-aggregation`, `pnpm test:reporting:location-filters`, `pnpm typecheck`, and `pnpm lint` after adding `/api/studio/reports/metrics/[metricId]` with summary, series, row-level detail output, UTC-safe day/week/month/year chart bucketing, selected-location query parity, and wiring the owner report modal to consume row details.
- Leaderboard ordering/query/presentation/response/score tests
- `pnpm test:smoke:reporting` logic suite passed; authenticated/deployed regression tail skipped 24 checks because owner/teacher cookies were not provided.
- `pnpm test:booking` reached local `http://localhost:3000` but skipped full assertions because default tenant `zenith` was not present.
- `pnpm test:smoke:mobile` reached local `http://localhost:3000`, passed invalid-token rejection, and skipped role flows because mobile credentials/subdomain env vars were not provided.
- Draft PR #185 from `codex/platform-completion-integration` to `staging`: GitHub `quality` workflow passed on 2026-05-12.
- Draft PR #185 from `codex/platform-completion-integration` to `staging`: Vercel preview passed on 2026-05-12.
- Draft PR #185 from `codex/platform-completion-integration` to `staging`: GitHub `quality`, Vercel preview, and `iOS Native Smoke` passed on 2026-05-13 after adding CI coverage for mobile client Store and iOS workflow guards.
- `pnpm test:demo-feature-visibility` for demo-only feature visibility layering, live-studio non-leakage, HQ settings/API/source coverage, and CI registration.
- `pnpm qa:provider-preflight:report` still reports missing manual evidence flags for staging SQL/RLS, provider QA, device QA, authenticated staging QA, and production smoke. The staging SQL verifier itself now passes, but the sign-off evidence flags are intentionally not set.

## HQ / Admin

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| HQ dashboard | PASS/PARTIAL | Authenticated staging browser/API sweep | Synthetic staging-only HQ user `qa-hq-staging@thecurrent.app` loaded `/hq`, `/hq/settings`, `/hq/studios`, `/hq/sales`, `/hq/leaderboards`, `/hq/analytics`, `/hq/support`, and `/hq/inbox` with no browser console/page errors. Production HQ smoke remains production-only. |
| HQ studios list/detail | PASS/PARTIAL | Authenticated staging browser/API sweep | `/hq/studios` and demo studio detail loaded; Onboarding tab showed payment readiness and multiple Stripe accounts. Manual create/update/destructive studio edits were not run. |
| HQ global feature toggles | PASS/PARTIAL | Runtime gate checks + feature-gate matrix + HQ browser/API sweep | Forms global off blocked web API and mobile bootstrap. HQ settings browser/API loaded current feature/demo settings; exhaustive hidden/visible browser sweeps for every role remain useful but are not a staging blocker. |
| HQ studio-specific feature toggles | PASS/PARTIAL | Runtime gate checks + feature-gate matrix + HQ browser/API sweep | Marketing and social studio-off checks passed. HQ studio detail/onboarding browser/API loaded for the demo tenant; exhaustive role-by-role visual sweep remains useful but is not a staging blocker. |
| HQ onboarding manifest/app package readiness | PASS | Manifest export + `pnpm onboarding:apps --dry-run` | Manifest now exposes app package validation errors, planned artifacts, release checklist links, payment readiness, and operator commands. Prep runner writes an app package summary JSON on real runs. |
| HQ multi-Stripe account setup API | PASS/PARTIAL | Route/build/routing logic + authenticated staging HQ API/browser sweep | HQ stripe-account API returned the two charges-enabled connected test accounts and the onboarding tab exposed multi-account payment readiness. Manual browser add/disable account mutations remain non-blocking until production/live setup. |
| HQ sales/leads/demo requests | PASS/PARTIAL | Authenticated staging browser/API sweep + previous demo request checks | Sales leads, agents, and demos APIs returned 200 and `/hq/sales` loaded. Needs deployed production check only when ads/real inbound lead sources are running. |

## Authentication / Access

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Owner login | PASS | Mobile API smoke owner login + authenticated route smoke | Web rendered owner pages passed via session cookie. |
| Teacher login | PASS | Mobile API smoke teacher login + authenticated route smoke | Web rendered teacher pages passed via session cookie. |
| Client login | PASS | Booking browser login + mobile client smoke | Client booking login worked locally. |
| Feature-gated direct routes | PASS/PARTIAL | `pnpm test:feature-gates` + runtime checks | Integrated matrix now covers 13 feature keys, 16 dashboard route guards, 17 mobile links, 96 local route/helper checks, and teacher-inbox social-tab hiding when Social is disabled, including forms, marketing, social, store, vault, dashboard links, mobile bootstrap, and direct routes. Manual visual checks still useful. |
| Demo account isolation | PASS/PARTIAL | `pnpm test:demo-feature-visibility` + source coverage | Demo-specific feature visibility controls now exist in HQ settings and apply only when the resolved studio is the configured demo studio. Demo overrides do not leak into live studios and cannot override global/studio disables. Staging SQL rollout is now applied; browser/staging QA for previous demo-account takeover regression remains. |

## Booking / Payments / Stripe

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Public booking UI | PASS/PARTIAL | Browser render smoke + booking API E2E | Full no-credit-card UI checked via API E2E rather than manual Stripe Elements browser card form. |
| Booking flow config resolver | PASS | `pnpm test:booking:flow-config` | Pure logic regression covers separate single/subscription/pack offers, default selections, per-class pack-only overrides, fixed/discount/pack pricing, legacy config normalization, and vault embed visibility/headline settings. |
| Vault/course embed | PASS/PARTIAL | `pnpm test:booking:vault-embed`, typecheck, staging browser spot-check | Separate `/embed/vault` route exists, the booking-flow workspace exposes its embed code, and the embed honors subscription/bundle/course visibility plus a disabled/empty state. Staging browser QA rendered vault subscriptions/courses without runtime markers. |
| Booking PaymentIntent creation | PASS | Real API call on Joy connected account | Connected account matched in local launch-readiness QA. |
| Stripe test card confirmation | PASS | Stripe API confirmed PaymentIntent | Used test mode. |
| Stripe success webhook | PASS | Signed local webhook to `/api/webhooks/stripe` | Payment updated to `SUCCEEDED`. |
| Confirm-payment booking creation | PASS | Real API call after payment success | Booking became `CONFIRMED`. |
| Stripe refund webhook | PASS | Real refund + signed webhook | Payment became `REFUNDED`; booking became `CANCELLED`. |
| Cancellation policy outcomes | PASS/PARTIAL | `pnpm test:cancellation:policy` + web/mobile typecheck/lint | Web and mobile cancellation routes now share policy semantics; mobile now withholds credits inside late/no-refund windows, promotes waitlist after cancellation, and shows the policy outcome message in-app. Client booking-list previews now expose structured cancellation policy data (`refundStatus`, `refundAmount`, `lateFeePercent`, `creditRestored`) and explicit credit restore/forfeit copy before cancellation. Cancellation emails now format refund amounts with the payment currency instead of a hardcoded dollar symbol. Needs real Stripe refund/provider QA. |
| Multi-Stripe routing helper | PASS | `pnpm test:multi-stripe-routing` | Pure routing coverage passed. |
| Booking/subscription minor-unit conversion | PASS/PARTIAL | `pnpm test:currency`, typecheck/build | Booking PaymentIntent, Checkout Session, vault subscription, class-pack auto-renew, confirm-payment, session readback, and Stripe webhook refund/invoice paths now use the shared minor-unit helper for two-decimal and zero-decimal currencies. Needs deployed Stripe test-mode confirmation for zero-decimal currencies. |
| Multi-location multi-account live QA | BLOCKED | Need test studio with two connected accounts/locations; `docs/dual-location-gbp-eur-stripe-qa-runbook.md` | Not yet manually verified against two real connected accounts. The dedicated runbook now defines the NI/GBP and Ireland/EUR staging acceptance plan for routing, account-scoped customers, refunds/cancellations, subscriptions, store/add-ons, webhooks, reporting, and mobile bootstrap. |
| Staging/prod webhooks | BLOCKED | Need public deployed endpoints and Stripe dashboard secrets | Local webhook passed; deployed webhook must be configured per environment. |
| Native Tap to Pay | TODO | Needs Stripe Terminal/Tap to Pay SDK; `pnpm test:payments:tap-to-pay-placeholder` guards current placeholders | Current implementation is not true native Tap to Pay. Pending in-person collection records are now kept as non-card-present placeholders until a real Stripe Terminal/Tap to Pay SDK collection path can reconcile provider evidence. |

## Schedule / Classes

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Studio schedule | PASS/PARTIAL | Desktop/mobile route render + API tests + staging owner schedule create/edit/cancel/detail QA | Staging owner QA created a temporary class type `cmp7ed5ce0001igx4boww9cnv`, created class session `cmp7ef0640001js2ou96tlyvc`, verified the schedule window API returned the new class, loaded `/studio/schedule/cmp7ef0640001js2ou96tlyvc` with no Prisma/runtime errors, edited class timing/capacity through the API, and cancelled/deleted the no-booking class with 0 client and 0 waitlist notifications. The temporary QA class type was deactivated afterward. Booked-client check-in/alert polish remains useful, but basic owner create/edit/cancel/detail is no longer a staging blocker. |
| Studio/teacher/mobile date filtering | PASS | `pnpm test:schedule:timezone` + staging owner/teacher/public browser and mobile API probes | Date-only filters resolve in the studio/location timezone, including Dublin DST boundaries. Staging probe on 2026-05-15 verified owner `/api/studio/schedule?start=2026-05-15&end=2026-05-15` returned 6 same-day classes, client mobile `/api/mobile/schedule?from=2026-05-15&to=2026-05-15&mode=all` returned 6 same-day classes, teacher schedule API returned 6 classes for the selected week, and studio schedule/detail, teacher schedule/detail, and public booking pages rendered without Prisma/runtime errors. |
| Mobile credit booking action | PASS/PARTIAL | `pnpm test:mobile-schedule-credit-booking` + mobile typecheck | React Native schedule list/detail now receives available-credit action metadata, shows whether a paid class will use 1 credit or needs web checkout, and books natively when credits are available instead of sending every paid class to web checkout. Needs real-device QA. |
| Teacher schedule | PASS/PARTIAL | Desktop/mobile route render + API tests + staging teacher browser QA | Staging browser QA initially found a React hydration text mismatch on `/teacher/schedule`; `d6242852` replaced locale-sensitive schedule labels with deterministic labels. After refreshing the teacher session and moving the git-staging alias to the fixed deployment, `/teacher/schedule` rendered `My Schedule`, `Classes This Week`, `Total Bookings`, and `Avg. Fill Rate` with no console/page errors; `/api/teacher/schedule?date=2026-05-15` returned 7 classes. Note alert/check-in workflow polish remains useful. |
| Class types | PASS/PARTIAL | Routes build + staging owner create/edit/detail QA | Staging owner QA created temporary class type `cmp7ed5ce0001igx4boww9cnv`, edited name/description/duration/capacity/price/booking-flow config, loaded `/studio/classes/cmp7ed5ce0001igx4boww9cnv` with expected text and no console/page errors, and deactivated the QA artifact afterward. Broader visual polish for pills/currency remains optional before production. |
| Waitlist | PASS/PARTIAL | `pnpm test:waitlist:notifications` + cancellation route wiring | Notification settings now control email/SMS/chat reachability, and cancellation paths promote the queue. Needs browser/mobile join/claim/expiry QA with real delivery. |
| Cancellation-triggered waitlist promotion | PASS/PARTIAL | Mobile/web route wiring + policy tests | Web already promoted waitlist; mobile cancellation now also processes the waitlist queue and sends the claim notification. Needs end-to-end client waitlist QA. |
| Generic note alert | PARTIAL | Schedule alert logic coverage exists | Needs UI QA. |

## Clients / Profiles

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Client list/profile | PARTIAL | Desktop/mobile client list render + API tests | Needs deeper profile create/edit/comms QA. |
| Structured client notes | PASS | `pnpm test:client-notes` + components/routes + staging owner/teacher role QA | Client notes store author id/name/role, created timestamp, edit metadata, owner-scoped editing, teacher own-note editing, and legacy `staffNotes` display. Staging role QA created owner note `cmp7doc6r0005otzm9ofhjuwx`, verified teacher sees it as non-editable, verified teacher edit of owner note returns 403, created/edited teacher note `cmp7doex70007otzm7b5b0s5r`, and confirmed owner sees both notes. Owner and teacher client profile pages rendered with no console/page errors. |
| Bookings and commerce tabs | PASS/PARTIAL | `pnpm test:client-profile:commerce` + staging browser profile QA | Bookings, subscriptions/rebilling, and purchases/payment history collapse after four rows with show-more controls; store orders are deduplicated from generic payment rows, detail/receipt actions are present, vault/store purchase rows carry the relevant course/payment currency, and public account order history now formats totals with payment/studio currency instead of a hardcoded symbol. Staging browser QA on `seelobuilds@gmail.com` showed `ORD-20260515-5N2TDL`, `1 x Staging QA Water`, `£5.00`, `PROCESSING`, `Order details`, and `Payment record`; deeper receipt/provider polish remains useful. |
| Client communications tab | PASS/PARTIAL | `pnpm test:client-profile:communications` + inbox tests + staging chat reply QA | Profile actions open the intended shared client thread and can send through chat/email/SMS helpers. Deployed staging chat QA sent an owner `CHAT` message to synthetic client `charlotte.parker1@demo.com`, loaded it through the public client inbox API, posted a client reply, and confirmed the owner thread showed the reply. Email/SMS provider replies remain provider/manual; Twilio is skipped. |
| Support widget profile/action spacing | PASS/PARTIAL | `pnpm test:support-widget:layout` + staging mobile viewport browser spot-check | Dashboard pages reserve bottom safe-area space around the floating support launcher so final CTAs/profile actions can scroll clear of it, while inbox composers keep their local padding. Staging owner browser QA on 2026-05-15 checked `/studio/clients/cmp6x9t3y0008rvtkgfaw708k` and `/studio/clients` at 390x844 and 375x667: bottom-of-scroll actions had 0 launcher overlaps, and the opened support panel stayed inside the viewport. The launcher is still a floating overlay during normal scrolling, so broader visual polish remains useful but this no longer blocks staging profile/action spacing. |
| Client subscriptions/rebilling | PARTIAL | Routes/data exist | Needs profile QA and Stripe subscription QA. |

## Marketing / Automations / Segments

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Campaigns | PASS/PARTIAL | API create/detail/edit with multiple segments + `pnpm test:marketing:editor` + `pnpm test:marketing:templates` + `pnpm test:marketing:test-send` + `pnpm test:marketing:reachability` + staging owner browser/API sweep | Web API path passed. Campaign create/edit now has a shared plain-text/HTML composer, live email iframe preview, SMS preview, studio color/font branded generated HTML, saved template prefill from live studio templates, owner-only one-recipient test sends that do not mutate campaign stats, channel reachability/consent filtering, and signed opt-out links in marketing email/SMS sends. Staging owner browser QA loaded `/studio/marketing` and `/studio/marketing/campaigns/new` with no console/page errors; `/api/studio/campaigns` returned 200. Broader real provider delivery QA remains only if launch-critical. |
| Segments | PASS/PARTIAL | Segment preview + two segment create + selection in campaign/automation + staging owner browser/API sweep | API path passed. Staging owner browser QA loaded `/studio/marketing/segments/new` with no console/page errors; `/api/studio/segments` returned 200. Destructive segment edits remain optional/manual polish. |
| Automations | PASS/PARTIAL | API create/detail/edit with multiple segments, `pnpm test:automation:review`, staging cron auth, signed inbound Resend webhook, staging owner browser/API sweep | Stop-on-reply cancels later pending jobs in the same automation run, stop-on-booking proactively cancels matching pending follow-ups when the client books, and signed inbound Resend webhook reply-stop cancelled pending job `cmp72ekiy0005apuznmxoxy6t` on staging. Staging owner browser QA loaded `/studio/marketing/automations/new` with no console/page errors; `/api/studio/automations` returned 200. Broader real trigger/send/provider delivery QA remains only if launch-critical. |
| Form/waiver automation attachment | PASS/PARTIAL | Routes exist + staging owner forms browser/API sweep | `/studio/settings/forms` and `/api/studio/forms` loaded on deployed staging with owner auth and no console/page errors. Full automation-triggered send/sign remains partial unless launch-critical. |
| Mobile marketing segment parity | PASS/PARTIAL | `pnpm test:mobile-marketing:segments` + mobile typecheck/lint | Mobile marketing create/detail payloads now preserve multi-segment selections and stop conditions. Needs device UI QA if mobile marketing management is launch-critical. |
| Review automation and moderation | PASS/PARTIAL | `pnpm test:automation:review`, `pnpm test:teacher-reviews`, scheduled cron config | Review-request resync cron, milestone logic, concurrent booking-review idempotency, duplicate-submit locking, owner-configured auto-publish threshold, submitted-only owner moderation, and automation stop-condition logic have local coverage. GitHub `quality` now runs the automation review regression. Needs staging cron/provider delivery QA. |
| Klaviyo-style editor | PASS/PARTIAL | `pnpm test:marketing:editor`, `pnpm test:marketing:templates`, `pnpm test:marketing:test-send`, typecheck, staging owner browser sweep | Campaign create/edit supports raw HTML editing, branded generated email HTML, live email preview, SMS preview, variable preview substitution, API-backed saved template create/edit/delete/detail, and test-send controls for email/SMS. Staging owner browser QA loaded campaign/template creation pages with no console/page errors. Real provider test sends beyond the approved delivered email samples remain provider/manual if launch-critical. |
| Marketing consent/reachability | PASS/PARTIAL | `pnpm test:marketing:reachability`, `pnpm test:feature-gates`, typecheck/build | `Client` now has explicit email/SMS marketing opt-in fields defaulting off, owner/client signup/profile surfaces can record consent, campaign plus automation sends enforce opt-in before delivery/counting, `/api/marketing/opt-out` clears consent from signed public links, and `/api/webhooks/twilio/sms` clears SMS consent for STOP-style inbound replies while stopping reply-sensitive automations. Staging SQL is applied; browser QA, provider delivery QA, legal copy/policy review, and later production SQL rollout remain required before production blasts. |
| Reusable marketing templates | PASS/PARTIAL | `pnpm test:marketing:templates`, `pnpm test:feature-gates`, typecheck/build, staging owner browser/API sweep | Studio saved message templates now use live `MessageTemplate` APIs for list/create/detail/edit/delete, are marketing feature-gated, validate studio ownership/channel before campaigns or automations can link a template, and delete by detaching campaign/automation references while preserving copied message content. Staging owner browser QA loaded `/studio/marketing/templates/new`; `/api/studio/message-templates` returned 200. |

## Forms / Waivers

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Template creation | PASS | Browser modal typing/save + API lifecycle QA | Confirmed typing no longer loses focus after one character. |
| Template edit/delete | PASS | API lifecycle QA | Sent/signed request snapshot stayed immutable after template edit/delete. |
| Send form request | PASS/PARTIAL | API request send + `pnpm test:email-routing` + live staging Resend delivery | Sender is formatted as `Studio Name <subdomain@notify.thecurrent.app>` unless Resend reports a verified custom domain with a verified timestamp and domain id. Form request records persist the resolved sender address. Live staging form request email delivered to approved inbox `charlie@thecurrent.app`; production remains production-only. |
| Public signing page | PASS/PARTIAL | Public API sign lifecycle QA | Functional path passed; final visual browser QA still useful. |
| Signed evidence | PASS/PARTIAL | `pnpm test:forms:evidence` + live staging sign/export/storage QA | Signed response snapshots, evidence hash, JSON export, generated PDF export, standalone verification, duplicate-sign lock, and signed-record immutability have local coverage. Live staging sign/export/private-storage evidence passed for request `cmp6y98h00013rvtk5amvy9fa`; production legal review remains production-only. |
| Signed PDF artifact | PASS/PARTIAL | `GET /api/forms/[token]/evidence?format=pdf` + `pnpm test:forms:evidence` + `pnpm test:forms:evidence-storage` + live staging storage QA | Generates an evidence PDF with the evidence hash and stores a private Supabase artifact when storage env vars are configured. Live staging PDF artifact stored in `uploads-private`; production storage verification remains production-only. |
| Legal/audit hardening | PASS/PARTIAL | Evidence hash + JSON/PDF export + verifier + `pnpm test:forms:audit` + `pnpm test:public-request-security` + live staging audit/storage QA | Sent/opened/signed/signed-copy/evidence-export/PDF-stored audit event recording, standalone evidence verification, same-origin POST checks, private artifact pathing, and in-memory throttling are implemented. Live staging audit events and private PDF storage passed; final legal/policy review remains manual before production. |
| Resend signed copy | PASS/PARTIAL | Route exists; signed-copy email includes evidence PDF link + live staging delivery | Signed-copy email delivered to approved inbox through Resend on staging. Production delivery remains production-only. |

## Store / Commerce

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Store dashboard | PASS/PARTIAL | Desktop/mobile route render + API build checks, `pnpm test:store:checkout`, `pnpm test:store:fulfillment`, `pnpm test:store:inventory`, owner staging browser/API spot-check | Store dashboard and mobile store revenue stats now sum paid order totals instead of nullable studio earnings. Owner order fulfillment updates now support processing/shipped/delivered transitions and mark delivered line items fulfilled. Dashboard now surfaces active booking add-on count, drink product count, partner-brand count, and vendor-managed stock status for third-party catalog products. Owner `/studio/store` on staging shows `1 Pending Orders`, `£5.00 Revenue`, and the QA product; a later owner browser/API sweep loaded `/studio/store` and `/api/store` with no console/page errors. Deeper order-management presentation review remains. |
| Studio-created products | PASS/PARTIAL | Routes/components exist + `pnpm test:store:inventory` + staging owner catalog browser/API sweep | Custom product creation persists brand name, third-party flag, image, price, and stock; studio-created product inventory stays editable. Staging owner browser QA loaded `/studio/store/catalog`; `/api/store/catalog` returned products/categories. Browser create/edit/publish remains optional/manual unless product-management launch polish is required. |
| Client profile product purchase | PASS/PARTIAL | Components/routes exist, public account Orders tab staging spot-check, owner client-commerce browser spot-check | Approved client login shows the paid store order in the public account Orders tab. Owner client-commerce tab now also shows the paid order, product line, amount, processing status, and detail/payment controls. |
| Public store | PASS/PARTIAL | `pnpm test:store:checkout`, typecheck, deployed staging Stripe Checkout success/expiry, public account Orders tab browser spot-check | Public storefront checkout creates a connected-account Stripe Checkout Session, links the order to a STORE-origin Payment row, redirects the cart to Stripe, and reconciles paid/failed/expired/refunded order states through webhooks. Hosted success and expiry both pass on staging, the public account Orders tab shows `ORD-20260515-5N2TDL` as `PROCESSING` for `£5.00`, and owner Store Orders shows the same order with linked paid payment. |
| Store currency handling | PASS/PARTIAL | Type/build, previous route checks, `pnpm test:currency`, `pnpm test:store:checkout`, deployed GBP hosted Checkout success | Staff/profile purchase routes and public store checkout use the shared minor-unit helper for Stripe amounts. GBP hosted Checkout success passed on staging; zero-decimal and production/live payment paths remain future/manual. |
| Product inventory editing | PASS/PARTIAL | `pnpm test:store:inventory` + staging owner catalog browser/API sweep | Create/edit/archive/publish/inventory validation has local logic coverage. Store product delete now archives/unpublishes instead of hard-deleting sold-product history. Third-party/catalog inventory is explicitly vendor-managed in the UI and blocked from studio inventory edits at the API boundary. Staging catalog browser/API load passed; manual inventory mutation review remains optional unless launch-critical. |
| Store stock reservations | PASS/PARTIAL | `pnpm test:store:inventory-reservations`, `pnpm test:store:checkout`, deployed Checkout expiry/success | Public checkout/staff purchase reservation logic decrements/restores stock and handles out-of-stock after post-decrement DB state. Public checkout restores inventory if Stripe session creation fails, expires, or payment fails. Deployed expiry and success paths pass; stock-race browser/manual review remains useful. |
| Booking add-ons | PASS/PARTIAL | `pnpm test:booking:add-ons`, typecheck, staging browser booking checkout | Public and embedded booking checkout now render a compact add-ons panel sourced from products marked `showOnBookingEmbed`; drinks/extras add to the public store cart with studio product, variant, and stock metadata, then use the Stripe-backed store checkout. Staging browser QA showed `Staging QA Water` as an add-on in the public booking checkout. Live add-on payment/provider polish remains useful before production. |

## Reporting / Analytics / Leaderboards

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Studio reports | PASS/PARTIAL | Full reporting logic suite + authenticated regression + staging owner browser drilldown QA | Fixed booking status total mismatch, added owner report detail-row drilldowns, and now includes paid store order revenue in owner totals/trends/drilldowns. Instructor rows expose richer columns and shared covered sorting across every sortable column. Non-refundable cancellation count, kept revenue, and capacity-share math now share a covered helper across summary/series/drilldowns. Staging owner report page and revenue drilldown modal rendered without Prisma/runtime errors on 2026-05-15. |
| Mobile reports | PASS/PARTIAL | Mobile smoke owner/teacher/client reports passed | Owner mobile revenue series now includes paid store orders locally; accuracy still needs dataset checks. |
| Reporting date windows | PASS/PARTIAL | `pnpm test:reporting:date-range`, `pnpm test:reporting:mobile-context`, full reporting smoke, strict deployed staging reporting smoke | Preset report ranges now use calendar-day windows, so one-day/today-style requests start at local midnight instead of pulling a rolling 24-hour window. Custom web/mobile ranges already send explicit start/end dates. Strict deployed staging reporting smoke with data/integrity required passed 24/0/0 after the docs push; GitHub PR-based Reporting Smoke still times out in localhost CI data-presence checks and is tracked as PR #184/main readiness, not a current staging blocker. |
| Reporting currency/location filters | PASS | `pnpm test:reporting:location-filters` + staging report API/browser probes | Owner reports include location and currency query args, selected-location metadata, drilldown query parity, class/booking/client/cancellation query filters, and store revenue filtering by Stripe accounts assigned to the selected location. Staging API probes returned GBP 30-day revenue/drilldown rows and GBP location-filtered store revenue for `QA Northern Ireland GBP`; a fresh EUR staging fixture returns 30-day EUR revenue `75`, EUR location revenue `75`, and 1 EUR revenue drilldown row for `QA Ireland EUR`. Owner browser QA showed the currency switcher offers `GBP` and `EUR` only, not an all-currency option; GBP view showed pound formatting, EUR view showed `€75.00`, and screenshot `/tmp/pilates-report-currency-switcher-staging.png` captured the final state. |
| Store revenue reporting | PASS/PARTIAL | `pnpm test:reporting:revenue-summary`, `pnpm test:reporting:metric-drilldown`, `pnpm test:reporting:mobile-owner-series`, `pnpm test:reporting:studio-owner-metrics`, `pnpm typecheck`, strict deployed staging reporting smoke | Paid store orders now count in owner report revenue total, previous-period comparison, six-month trend, revenue source breakdown, metric drilldown rows, and mobile owner revenue series. Location-filtered store revenue is attributed only when the Stripe connected account is assigned to the selected location. Owner reports now support net revenue vs gross sales modes so refunded amounts can be excluded or included consistently in totals, series, and drilldowns. Staging now has paid store order `ORD-20260515-5N2TDL`; manual report presentation review remains useful. |
| Report drilldowns | PASS | `pnpm test:reporting:metric-drilldown`, `pnpm test:reporting:drilldown-aggregation`, `pnpm test:reporting:location-filters`, `pnpm test:reporting:non-refundable-cancellations`, `pnpm typecheck`, `pnpm lint`, full reporting smoke, staging owner browser drilldown QA | Server-side metric drilldown contract returns metric metadata, summary, series, and row-level details for revenue, bookings, unique/new clients, classes, attendance, fill rate, and non-refundable cancellation metrics. On staging, the owner Revenue drilldown modal loaded the remote detail rows successfully with 402 GBP revenue rows and no Prisma/runtime errors; screenshot saved at `/tmp/pilates-report-drilldown-staging.png`. |
| Reporting performance | PASS/PARTIAL | `pnpm test:reporting:performance`, full reporting smoke | Owner reports auto-load on entry and refresh on manual action, filter changes, and focus/visibility return after a cooldown. Studio report responses now emit `Server-Timing` and `X-Report-Duration-Ms` headers with structured timing logs for load/build/fallback paths. Needs staging timing review against real datasets and agreed response-time targets. |
| Leaderboards | PASS | query/response/presentation/score tests + authenticated staging desktop/mobile browser/API QA | Entry ordering is stable by rank, score, then id. Active leaderboard surfaces normalize configured colors and choose readable foreground text for accent panels and text accents. Authenticated staging QA on `https://staging.thecurrent.app/studio/leaderboards` returned page 200 on desktop and mobile, loaded the visible Leaderboards heading without Prisma/runtime markers, returned 200 for `/api/leaderboards?type=STUDIO` and `/api/leaderboards?type=TEACHER` with 4 rows each, and confirmed the sidebar footer is not visibly/clickably overlapped after `9f2105b7`; screenshots saved at `/tmp/pilates-leaderboards-desktop-staging.png` and `/tmp/pilates-leaderboards-mobile-staging.png`. |
| Website analytics/Clarity | PARTIAL | Routes/build | Need deployed heatmap verification. |

## Class Flows / Training / Growth Academy / Social

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Studio class flows | PASS/PARTIAL | Desktop/mobile route render + API shape smoke + staging owner browser/API sweep | Staging owner browser QA loaded `/studio/class-flows` with expected text and no console/page errors; `/api/class-flows` returned categories, featured content, progress, and permissions. Deeper category/content mutation QA remains optional/manual unless launch-critical. |
| Teacher class flow contribution | PASS/PARTIAL | API toggle test off/on/off | Disabled blocks teacher create; enabled lets teacher create category/content through admin-equivalent APIs. Needs visual UI sweep. |
| Training requests | PARTIAL | Routes/components exist | Needs request/schedule QA. |
| Growth Academy live event registration | PASS/PARTIAL | `pnpm test:growth-academy:registration` | Capacity, duplicate registration, and owner/studio attribution edges have local coverage. Needs browser/provider notification QA. |
| Private Ask Current | PASS/PARTIAL | `pnpm test:support-conversations` | Studio support conversations now gate existing threads by owner/studio access. Needs browser UX and Current staff workflow QA. |
| Social inspiration integration | PASS/PARTIAL | Social/inspiration commits are already in staging; social gates tested; staging Instagram OAuth-start probes | Instagram env exists and OAuth-start reaches Instagram for studio/teacher with the current staging callback. Live provider/OAuth QA remains blocked on Meta dashboard allowed-redirect confirmation and real OAuth/webhook event evidence. TikTok is skipped. |

## Inbox / Communications

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Studio inbox | PASS/PARTIAL | Owner route render + mobile inbox API + staging owner/client chat QA | Owner `/studio/inbox` rendered on deployed staging. Owner `CHAT` send, public client inbox read/reply, and owner thread reload all returned 200 with no console/page errors. Real email inbound mailbox behavior remains Resend/provider partial; SMS/Twilio remains skipped. |
| Teacher inbox | PASS/PARTIAL | Teacher route render + mobile inbox API + `pnpm test:feature-gates` + staging teacher browser QA | Owner-level teacher inbox disable hides/blocks the teacher inbox, quick-message pills exist, and the embedded Social tab disappears when Social is disabled. Staging browser QA initially found the compose client autocomplete treating `{ clients }` as an array; `d18ef638` fixed the response handling. After redeploy, `/teacher/inbox`, `/api/teacher/clients`, and `/api/teacher/inbox` passed with 66 clients/conversations and no console/page errors. Real send/receive/read-unread and provider replies remain partial. |
| Client inbox/mobile inbox | PASS/PARTIAL | Mobile smoke passed inbox endpoints + public client web inbox staging QA | Public client inbox API loaded the owner chat message and accepted a client reply on deployed staging. Mobile API smoke already covers inbox endpoints; device UI remains skipped/future. |
| Email replies | PASS/PARTIAL | Signed Resend inbound webhook QA | Signed inbound webhook creates the studio inbox message and cancels reply-sensitive pending automation follow-ups. True mailbox-to-Resend receiving/body-fetch behavior remains manual/provider partial. |
| SMS/voice | BLOCKED/PARTIAL | Twilio env/provider needed | Needs live provider QA. |

## Native Mobile Apps

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| React Native app compile quality | PASS | typecheck/lint | Passed. |
| React Native API compatibility | PASS/PARTIAL | Authenticated mobile smoke owner/teacher/client | Good API coverage, not device UI. |
| React Native route parity | PASS/PARTIAL | `pnpm test:smoke:mobile:auth-routing`, `pnpm test:smoke:mobile:routing`, `pnpm test:mobile-client-store`, `pnpm test:mobile-compliance-links`, mobile typecheck/lint | Client Plans now passes the root app route guard, teacher Reports/Inbox tabs respect teacher feature flags, client Vault list/detail screens use live client-vault APIs, client Store now supports native listing/detail for enabled stores with a web checkout handoff, and Profile exposes support/privacy/terms plus account-deletion handoffs from bootstrap metadata. Full native checkout and device QA remain. |
| Swift app compile quality | PASS/PARTIAL | `swift build`, `pnpm test:ios-native-workflow`, GitHub `iOS Native Smoke` | Native foundation builds locally and GitHub-hosted macOS CI passed Swift package plus CurrentNativeApp simulator build on PR #185. Local simulator rerun is blocked by this Mac's CoreSimulator/iOS platform mismatch; real device/TestFlight QA remains. |
| Swift feature-gated navigation | PASS/PARTIAL | `swift test`, `swift build`, simulator build, `pnpm test:mobile-compliance-links` | Swift decodes all bootstrap feature flags with backwards-compatible defaults for newly added flags, hides owner/teacher/client tabs for disabled reports, inbox, vault, class flows, social/community, and leaderboards, and Profile links support/privacy/terms plus account-deletion handoff metadata. Needs simulator/device visual QA. |
| Real iOS device QA | BLOCKED | Needs device/TestFlight | Not done. |
| Real Android device QA | BLOCKED | Needs Android build/device | Not done. |
| Push notifications | BLOCKED | Needs device/provider credentials | Not done. |
| App store submission | BLOCKED/TODO | Needs signing/App Store Connect/Play Console | Future release work. |
