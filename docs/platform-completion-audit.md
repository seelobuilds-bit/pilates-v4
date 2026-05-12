# Platform Completion Audit

Date: 2026-05-12
Branch: `codex/platform-completion-integration`
PR: https://github.com/seelobuilds-bit/pilates-v4/pull/185

This audit maps the full platform-completion prompt to concrete evidence. It is not a production sign-off. The goal is not complete until every item is either implemented and verified at the required level, or explicitly accepted as blocked with the missing credential, device, account, provider setup, or follow-up action.

## Current Verdict

Status: NOT COMPLETE.

Reason: local automated QA, CI, and unauthenticated Vercel preview smoke are green, but the prompt requires staging authenticated role QA, real provider QA, real multi-account Stripe verification, physical device QA, and production smoke/log monitoring. Those are still blocked by missing credentials, devices, provider dashboards, live test accounts, or explicit release approval.

## Core Integration Evidence

| Requirement | Evidence | Status |
| --- | --- | --- |
| Use staging as the base | `codex/platform-completion-integration` was created from `staging` and PR #185 targets `staging`. | PASS |
| Keep PR #184/main untouched | PR #184 remains draft `staging` -> `main`; no merge to `main` was performed. | PASS |
| Preserve unrelated branches/worktrees | Worktrees remain separate; no deletion/cleanup of `codex/preview-homepage` or `feature/nyp-custom-embed-theme`. | PASS |
| Preserve unrelated untracked file | `/Users/charlie/Development/pilates-v4/figma-instagram-grid.js` remains untracked and untouched. | PASS |
| Integrate cluster branches | All local `codex/platform-completion-*` cluster branches are ancestors of `codex/platform-completion-integration`. | PASS |
| CI on integration PR | PR #185 GitHub `quality` passed on head `13f9afba`; this audit-log slice still needs a new PR run after push. | PARTIAL |
| Vercel preview | PR #185 Vercel preview passed: `https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app`. | PASS |
| Preview unauthenticated smoke | `TEST_BASE_URL=preview pnpm test:smoke` passed; mobile invalid-token check passed; booking/reporting deeper checks skipped without tenant/cookies. | PARTIAL |

## Named Files

| File | Evidence | Status |
| --- | --- | --- |
| `docs/current-software-qa-matrix.md` | Updated with integrated QA, PR #185 CI/Vercel evidence, and blocked/skipped checks. | PASS |
| `docs/plain-english-brain-dump-backlog.md` | Updated to distinguish implemented local coverage from staging/provider/device follow-up. | PASS |
| `docs/sign-off-report.md` | Updated with integrated validation and explicit non-production sign-off. | PASS |
| `docs/sql-rollout-checklist.md` | Updated with SQL/RLS verifier instructions and current configured DB evidence. | PASS |
| `docs/platform-completion-cluster-plan.md` | Read during initial inspection; cluster work proceeded as branches. | PARTIAL |
| `docs/mobile-private-apps.md` | Read during initial inspection; mobile release remains blocked by device/store/provider work. | PARTIAL |
| `docs/mobile-private-release-runbook.md` | Read during initial inspection; release execution still pending. | PARTIAL |
| `docs/mobile-compliance-checklist.md` | Read during initial inspection; compliance remains pending real build/store review. | PARTIAL |
| `docs/swift-ios-foundation.md` | Updated with Swift feature decoding/defaults and test evidence. | PASS/PARTIAL |
| `docs/studio-branding-app-foundation.md` | Read during initial inspection; HQ app package generation improved, real launch package still pending. | PARTIAL |

## Required Commands And Current Evidence

| Command or gate | Result | Notes |
| --- | --- | --- |
| `pnpm exec prisma validate` | PASS | Local integrated branch. |
| `pnpm db:verify:sql-rls` | PASS/PARTIAL | Required rollout checks pass; 21 SQL files, 118 public tables, 0 public tables with RLS disabled, 0 flagged anon/authenticated grants. New form audit-event SQL is reported as pending additive rollout. Needs explicit staging/prod URLs. |
| `pnpm test:feature-gates` | PASS | 13 feature keys, 16 dashboard guards, 17 mobile links, 96 route/helper checks. |
| `pnpm test:multi-stripe-routing` | PASS | Logic coverage; not a substitute for two real connected Stripe accounts. |
| Reporting regression suite | PASS/PARTIAL | Logic suite and CI steps passed; authenticated browser/API tail skipped without cookies. |
| Mobile smoke suite | PASS/PARTIAL | Route/auth logic passed; preview role flows skipped without mobile credentials/subdomain env vars. |
| Booking/payment/subscription tests | PARTIAL | Local/preview app reachable; full assertions skipped because default tenant `zenith` was absent. |
| Forms lifecycle/evidence tests | PASS/PARTIAL | Local form evidence/hash/signing immutability, on-demand evidence PDF export, private PDF artifact pathing/upload attempt, standalone evidence verification, form audit metadata, same-origin POST, and throttling logic passed; audit SQL rollout and live durable storage/provider QA remain TODO. |
| Marketing/automation tests | PASS/PARTIAL | Local review automation and mobile segment tests passed; live delivery/reply stop behavior still needs providers. |
| Store/payment tests | PASS/PARTIAL | Inventory and reservation tests passed; live payment checkout/receipts still need Stripe/provider QA. |
| `pnpm typecheck` | PASS | Local and PR #185 CI. |
| `pnpm --dir mobile typecheck` | PASS | Local and PR #185 CI. |
| `pnpm lint` | PASS/PARTIAL | 0 errors, 48 existing warnings. |
| `pnpm --dir mobile lint` | PASS | Local and PR #185 CI. |
| `pnpm build` | PASS | Local and PR #185 CI. |
| `swift test` | PASS | 2 feature availability tests. |
| `swift build` | PASS | Native foundation package. |
| `xcodebuild ... iOS Simulator` | PASS | Simulator build succeeded locally. |
| `git diff --check` | PASS | Local integrated branch. |

## Phase Audit

| Phase | Prompt requirement | Evidence | Status |
| --- | --- | --- | --- |
| 1 | HQ/studio/demo feature visibility and direct route/API/mobile coverage | Feature-gate matrix expanded to 96 route/helper checks; SQL/RLS verifier added. Demo-specific visibility still documented as separate future control set. | PARTIAL |
| 1 | SQL/RLS verifier, standalone SQL, public table RLS | `pnpm db:verify:sql-rls` passes required checks for the current configured DB and reports new form audit-event SQL as pending; staging/prod URLs still need explicit runs. | PARTIAL |
| 2 | Booking flow settings, timezone consistency, waitlist, credits, cancellation | Timezone, cancellation, waitlist notification, and mobile cancellation logic covered locally. Browser, email/SMS, Stripe refund, and credit UX staging QA remain. | PARTIAL |
| 3 | Clients, profiles, inbox, communications | Client profile thread targeting and inbox formatting tests pass. Real inbound replies, unread browser behavior, and provider delivery remain. | PARTIAL |
| 4 | Forms, waivers, signing, legal evidence | Template lifecycle/signing/evidence hash, JSON export, generated PDF export, private artifact upload attempt, signed-copy PDF link, standalone evidence verifier, same-origin/throttling guards, and app-level audit event writes exist. Audit SQL rollout, live durable storage verification, and live resend delivery remain incomplete. | PARTIAL |
| 5 | Marketing, reviews, Growth Academy, social | Multi-segment/mobile segment, review automation logic, support conversations, and registration tests pass. Live email/SMS delivery, replies, provider OAuth/webhooks, TikTok Shop remain blocked/TODO. | PARTIAL |
| 6 | Store, commerce, products, payments, currency, Tap to Pay | Product/inventory/reservation logic implemented and tested. Public checkout/payment success/failure, receipts, stock through live payment, and native Tap to Pay remain blocked/TODO. | PARTIAL |
| 7 | Multi-Stripe accounts and routing | Account-scoped customer logic and routing tests pass. Needs two real connected test accounts, deployed webhook reconciliation, and reports/mobile verification. | PARTIAL |
| 8 | Reporting, dashboard, analytics, leaderboards | Reporting logic/CI regression steps pass; leaderboard ordering stable. Authenticated report smoke, drilldown UX, performance targets, and staging data accuracy remain. | PARTIAL |
| 9 | React Native / Expo | Mobile typecheck/lint and route/auth smoke pass. EAS builds, push delivery, and physical iPhone/Android QA remain blocked. | PARTIAL |
| 10 | Swift iOS | Swift bootstrap/navigation feature gates, test target, build, and simulator build pass. Real iPhone/TestFlight/private distribution QA remains blocked. | PARTIAL |
| 11 | HQ onboarding and app generation | Manifest/app package artifact readiness improved and dry-run tested. Real launch studio artifact generation, native builds, and release packet attachment remain. | PARTIAL |

## Provider, Device, And Production Blockers

| Area | Missing evidence | Required next action |
| --- | --- | --- |
| Stripe payments/webhooks | Real deployed webhook success/refund/subscription reconciliation, plus two connected test accounts by location/currency. | Provide/create two Stripe connected test accounts, webhook secrets for staging, and valid test tenant. |
| Resend email | Real delivery, inbound replies, resend signed copy, and reply-to inbox behavior. | Provide staging Resend domain/inbound config and test inboxes. |
| Twilio SMS | Real send/reply behavior and waitlist/cancellation SMS notifications. | Provide Twilio staging credentials and test phone numbers. |
| Instagram/TikTok | OAuth, webhooks, auto-DM, AI replies, provider failure handling. | Provide live provider app credentials/webhook setup. |
| Expo push | Push token registration and tap routing on physical devices. | Provide EAS/device setup and push credentials. |
| React Native devices | Owner/teacher/client on iPhone and Android. | Run EAS preview builds and physical device QA. |
| Swift devices | Real iPhone, TestFlight/private distribution. | Run archive/signing/TestFlight or private distribution with device. |
| Staging authenticated browser QA | HQ, owner, teacher, client, demo, mobile web, embed user. | Provide cookies/credentials for staging or a seeded valid tenant. |
| Production smoke | Homepage, auth roles, booking payment, forms, store, marketing, inbox, reports, feature toggles, mobile bootstrap, provider webhooks, 24h logs. | Only run after staging/provider/device gates are complete and production SQL/RLS is verified. |
