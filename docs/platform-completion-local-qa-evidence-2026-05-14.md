# Platform Completion Local QA Evidence

Date: 2026-05-14
Branch: `codex/platform-completion-integration`
PR: #185, `codex/platform-completion-integration` -> `staging`

This evidence log captures the latest local and PR-preview checks run after the staging SQL unblock. It is not a launch sign-off because authenticated staging QA, provider QA, real-device QA, and production smoke remain blocked or incomplete.

## Current State

- Latest validated PR evidence head before this docs-only blocker-map update: `d43946806a52659cb8aac917b8894ea1fe0ec3c2`.
- Tracked worktree was clean.
- Unrelated untracked file still present and untouched: `figma-instagram-grid.js`.
- PR #185 remained open and draft.
- Vercel and Vercel Preview Comments passed on PR #185.
- PR #185 `quality`, Vercel, Vercel Preview Comments, and `iOS Native Smoke` passed on this head.
- Fresh PR #185 preview core smoke passed against `https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app`.

## Database And Schema

Passed:

- `pnpm exec prisma validate`
- `SQL_RLS_DATABASE_URL="$SQL_RLS_DATABASE_URL" pnpm db:verify:sql-rls`
- `pnpm test:sql-rollout-coverage`

Latest SQL/RLS verifier result:

- Standalone SQL files checked: 25
- Public tables checked for RLS: 119
- Public tables with RLS disabled: 0
- Flagged anon/authenticated grants: 0

Important limitation:

- Production SQL/RLS was not run or touched.

## Build, Type, Lint, And Preview

Passed:

- `pnpm typecheck`
- `pnpm lint`
- `pnpm --dir mobile typecheck`
- `pnpm --dir mobile lint`
- `pnpm build`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:authz`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_BOOKING_SUBDOMAIN=current-demo-admin TEST_HTTP_TIMEOUT_MS=25000 pnpm test:booking`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_BOOKING_SUBDOMAIN=current-demo-admin TEST_HTTP_TIMEOUT_MS=25000 pnpm test:integration`

Integration-suite limitation:

- The final reporting browser/API tail skipped 24 authenticated checks because `TEST_OWNER_COOKIE` and `TEST_TEACHER_COOKIE` were not available.

## Feature Gates, Booking, Payments, And Currency

Passed:

- `pnpm test:feature-gates`
- `pnpm test:demo-feature-visibility`
- `pnpm test:booking:flow-config`
- `pnpm test:booking:add-ons`
- `pnpm test:booking:vault-embed`
- `pnpm test:multi-stripe-routing`
- `pnpm test:currency`
- `pnpm test:cancellation:policy`
- `pnpm test:mobile-schedule-credit-booking`
- `pnpm test:payments:tap-to-pay-placeholder`

Important limitation:

- Multi-Stripe and currency evidence is still local logic coverage. It does not replace two real Stripe connected test accounts, deployed webhooks, real refunds, subscriptions, and location/currency reporting QA.

## Store, Reporting, And Analytics

Passed:

- `pnpm test:store:checkout`
- `pnpm test:store:inventory`
- `pnpm test:store:inventory-reservations`
- `pnpm test:store:fulfillment`
- `pnpm test:mobile-client-store`
- `pnpm test:smoke:reporting`
- `pnpm test:reporting:location-filters`
- `pnpm test:reporting:revenue-summary`
- `pnpm test:reporting:metric-drilldown`

The full reporting smoke chain passed its local logic checks for reporting, mobile reporting, leaderboards, vault, class flows, website analytics, marketing analytics, social analytics, and fallback payloads.

Skipped:

- `pnpm test:baseline:reporting:compare` skipped because `REPORTING_BASELINE_INPUT` was not set.

## Clients, Inbox, Waitlist, Reviews, Support, And Marketing

Passed:

- `pnpm test:client-notes`
- `pnpm test:client-profile:commerce`
- `pnpm test:client-profile:communications`
- `pnpm test:inbox:conversations`
- `pnpm test:waitlist:notifications`
- `pnpm test:automation:review`
- `pnpm test:teacher-reviews`
- `pnpm test:growth-academy:registration`
- `pnpm test:support-conversations`
- `pnpm test:support-widget:layout`
- `pnpm test:cron-inventory`
- `pnpm test:marketing:editor`
- `pnpm test:marketing:templates`
- `pnpm test:marketing:reachability`
- `pnpm test:marketing:test-send`
- `pnpm test:email-routing`

Important limitation:

- These are local logic checks. Real email/SMS delivery, inbound replies, reply-stop behavior, and provider IDs still require Resend/Twilio staging provider QA.

## Forms, Public Security, Mobile, And Native

Passed:

- `pnpm test:forms:evidence`
- `pnpm test:forms:audit`
- `pnpm test:forms:evidence-storage`
- `pnpm test:public-request-security`
- `pnpm test:mobile-invoice-gates`
- `pnpm test:mobile-marketing:segments`
- `pnpm test:mobile-compliance-links`
- `pnpm test:ios-native-workflow`
- `swift build` from `ios-swift/CurrentNativeFoundation`
- `swift test` from `ios-swift/CurrentNativeFoundation`

PR-preview mobile/owner smoke:

- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke:mobile`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke:owner`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke:studio-content`

Limitations:

- Mobile role checks skipped without role credentials/tokens.
- Owner authenticated checks skipped without `TEST_OWNER_COOKIE`.
- Fresh local `xcodebuild -project ios-swift/CurrentNativeApp.xcodeproj -scheme CurrentNativeApp -destination 'generic/platform=iOS Simulator' build` on 2026-05-14 is blocked by this Mac's CoreSimulator/Xcode platform mismatch (`CoreSimulator is out of date`; iOS 26.5 platform not installed). PR #185 GitHub `iOS Native Smoke` is the current simulator app build evidence.
- Physical iPhone/Android QA, EAS builds, push delivery, Swift physical-device QA, and private distribution remain blocked.

## HQ Onboarding And App Package

Passed:

- `pnpm onboarding:manifest -- --studioId cmmfcmhps0002iunvpv87ctds --out /tmp/current-demo-onboarding-manifest-fresh.json`
- `node scripts/prepare-studio-apps.mjs --manifest releases/current-demo-admin/studio-onboarding-manifest.json --dry-run`
- `node scripts/generate-studio-release-brief.mjs --manifest releases/current-demo-admin/studio-onboarding-manifest.json --dry-run`
- `node scripts/materialize-studio-app-assets.mjs --manifest releases/current-demo-admin/studio-onboarding-manifest.json --dry-run`

Fresh manifest result:

- Studio: `current-demo-admin`
- App package readiness: `true`
- Validation errors: `0`

Important limitation:

- Real launch studio artifact generation, native app builds, app signing, store/private distribution, and release packet attachment are still manual/operator tasks.

## Provider And Human Blockers

For the complete current access/blocker/approval map, use `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md` under "Access / Blocker / Approval Matrix". That checklist is the source of truth for approval-only blockers, credential/account blockers, provider setup blockers, test data blockers, device/manual QA blockers, production-only blockers, and future-goal items. When work resumes, do not rerun QA just to refresh this log unless code, config, SQL, provider setup, branch head, credentials, or target environment changed.

`pnpm qa:provider-preflight:report` still reports 13 blocked categories:

- Core app/session role users
- SQL/RLS evidence flags
- Stripe payments/webhooks/two connected accounts/refunds/subscriptions
- Resend email delivery/inbound
- Twilio SMS send/reply/STOP
- Supabase private evidence storage
- Automation scheduler/cron secrets
- Instagram OAuth/webhooks
- TikTok OAuth/webhooks/TikTok Shop
- Expo/mobile push/build credentials
- Swift/private release evidence
- Authenticated staging QA
- Production smoke readiness

## Merge And Launch Decision

PR #185 still needs an explicit merge decision and authenticated/provider/device QA before it can be treated as launch-ready.

Next continuation should work only on PR #185 and `staging`, skip blocked rows while continuing all unblocked staging work, and finish with one consolidated blocker report. Production, `main`, and PR #184 remain untouched until Charlie explicitly approves them.

Do not merge PR #184 to `main` and do not touch production until:

- PR #185 checks rerun and pass.
- Authenticated staging QA passes.
- The dual-location GBP/EUR Stripe runbook passes with two real connected Stripe test accounts.
- Provider/device preflight blockers are cleared or explicitly accepted.
- Production SQL/RLS and production smoke are explicitly approved.
