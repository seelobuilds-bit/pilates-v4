# Platform Completion Audit

Date: 2026-05-14
Branch: `codex/platform-completion-integration`
PR: https://github.com/seelobuilds-bit/pilates-v4/pull/185

This audit maps the full platform-completion prompt to concrete evidence. It is not a production sign-off. The goal is not complete until every item is either implemented and verified at the required level, or explicitly accepted as blocked with the missing credential, device, account, provider setup, or follow-up action.

Detailed prompt-to-artifact checklist and mandatory resume rules: `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md`.

## Current Verdict

Status: NOT COMPLETE.

Reason: local automated QA, staging SQL/RLS verification, CI, and unauthenticated Vercel preview smoke have passed, but the prompt also requires staging authenticated role QA, real provider QA, real multi-account Stripe verification, physical device QA, and production smoke/log monitoring. Those are still blocked by missing credentials, devices, provider dashboards, live test accounts, or explicit release approval.

Resume instruction: follow the "Resume Protocol / No-Loop Rules" and "Priority Order On Resume" sections in `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md`. Do not create more audit/checklist/docs work unless a real gate changes state. When an item is blocked by approval, credentials, provider setup, Stripe/test accounts, staging accounts, devices, manual QA, or production approval, record it, skip it for now, continue through the remaining unblocked real goal work, and finish with one consolidated blocker report.

Canonical blocker map: `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md` now contains the full Access / Blocker / Approval Matrix. That matrix separates approval-only blockers, credential/account blockers, provider setup blockers, test data blockers, device/manual QA blockers, production-only blockers, and future-goal items that should not block the current platform-completion goal.

## Next Continuation Rules

1. Work only on PR #185 and `staging` unless Charlie explicitly approves production or `main`.
2. Record blocked approval, credential, provider, test account, test data, device, or production rows and continue to the next unblocked real staging item.
3. Do not stop at the first blocker.
4. Do not loop on extra docs, polish, repeated checks, or tiny cleanup.
5. Continue until every unblocked real staging item has been attempted.
6. Produce one consolidated blocker report at the end.
7. Do not touch production, `main`, or PR #184 without explicit approval.

## Minimum Gate Summary

| Outcome | Minimum requirement |
| --- | --- |
| Merge PR #185 into `staging` | Current PR checks green, Vercel preview usable, latest required commits pushed, no GitHub branch-protection/review block, and Charlie explicitly approves the staging-only merge. |
| Complete staging QA | Post-merge staging SQL/RLS rerun, staging role credentials, test tenant data, provider setup or explicit skips, and mobile/device access if mobile is in current scope. |
| Certify dual GBP/EUR studio | NI/GBP and Ireland/EUR locations, two charges-enabled Stripe connected test accounts, location/account assignments, default/fallback review, staging webhook secret/events, test payment method, Stripe dashboard evidence, and approval for test-mode payments only. |
| Start production/main work | Explicit production/main approval, staging/provider/device gates passed or explicitly skipped/futured, production SQL/RLS approval/access, env verification, deploy/smoke/monitoring approval, and later PR #184/main approval. |

## Core Integration Evidence

| Requirement | Evidence | Status |
| --- | --- | --- |
| Use staging as the base | `codex/platform-completion-integration` was created from `staging` and PR #185 targets `staging`. | PASS |
| Keep PR #184/main untouched | PR #184 remains draft `staging` -> `main`; no merge to `main` was performed. | PASS |
| Preserve unrelated branches/worktrees | Worktrees remain separate; no deletion/cleanup of `codex/preview-homepage` or `feature/nyp-custom-embed-theme`. | PASS |
| Preserve unrelated untracked file | `/Users/charlie/Development/pilates-v4/figma-instagram-grid.js` remains untracked and untouched. | PASS |
| Integrate cluster branches | All local `codex/platform-completion-*` cluster branches are ancestors of `codex/platform-completion-integration`. | PASS |
| CI on integration PR | PR #185 GitHub `quality`, Vercel, Vercel Preview Comments, and Swift package/simulator build are the live integration validation lane and must be checked on the current PR head before merging to `staging`. Latest inspected checks passed on the local QA evidence head. | PASS/PARTIAL |
| Vercel preview | PR #185 Vercel preview passed: `https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app`. | PASS |
| Preview unauthenticated smoke | `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke` passed on 2026-05-14 after staging SQL rollout. Booking/reporting deeper checks still need tenant/cookies. | PARTIAL |
| Preview protected-route smoke | PR #185 preview owner/content/mobile unauthenticated smoke passed on 2026-05-14: anonymous owner surfaces redirect to login and invalid mobile bearer tokens are rejected. Authenticated owner/mobile role checks are skipped until credentials are provided. | PARTIAL |
| Preview public/demo route sweep | PR #185 preview public/demo route sweep passed on 2026-05-14 for public marketing/policy routes and demo schedule/classes/clients/marketing/reports/store/settings/vault/inbox/leaderboards/class-flows/community surfaces. | PASS/PARTIAL |
| Existing mobile codebases inspected | `mobile/` React Native/Expo and `ios-swift/` Swift native foundations were inspected; both still require real-device release QA. | PARTIAL |
| Package scripts and CI inspected | `package.json`, `mobile/package.json`, and `.github/workflows/*` were inspected and now include web, mobile, Swift, provider-preflight, and platform-audit guard coverage. | PASS/PARTIAL |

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
| `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md` | Added as the granular prompt-to-artifact map covering every phase, named gate, provider/device blocker, dual-location GBP/EUR Stripe certification item, and exact "done means" next action. | PASS/PARTIAL |

## Required Commands And Current Evidence

| Command or gate | Result | Notes |
| --- | --- | --- |
| `pnpm exec prisma validate` | PASS | Local integrated branch. |
| PR #185 `quality` CI launch gates | PASS/PARTIAL | CI now explicitly runs Prisma schema validation, whitespace check, feature-gate, currency, multi-Stripe, booking-flow config, vault embed, cancellation policy, schedule timezone, waitlist notification, client communications/inbox, support/Growth Academy, teacher review, forms evidence/storage/audit/security, store reservation, booking add-on, mobile schedule credit booking, mobile marketing/invoice gates, provider-preflight, SQL rollout coverage, and platform-audit guards. This remains local/CI evidence only; provider/device/staging gates still require real external QA. |
| `pnpm test:sql-rollout-coverage` | PASS | Static guard now checks every `prisma/sql/add_*.sql` file is represented in the SQL/RLS verifier and rollout checklist, including form request versioning and signed evidence probes. |
| `pnpm db:verify:sql-rls` | PASS/PARTIAL | `SQL_RLS_DATABASE_URL="$SQL_RLS_DATABASE_URL" pnpm db:verify:sql-rls` passed against staging on 2026-05-14 after applying demo feature visibility, marketing consent, and form audit-event SQL. Latest run checked 25 standalone SQL files, 119 public tables, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. Production SQL/RLS remains unverified for this PR. |
| `pnpm qa:provider-preflight:report` | BLOCKED/PARTIAL | Report-only provider/device readiness preflight now lists the exact missing env and manual evidence flags for SQL/RLS, Stripe, Resend, Twilio, Supabase evidence storage, automation cron, Instagram, TikTok, Expo/mobile, Swift/private release, authenticated staging QA, and production smoke. Strict `pnpm qa:provider-preflight` must pass before launch sign-off. |
| `pnpm test:feature-gates` | PASS | 13 feature keys, 16 dashboard guards, 17 mobile links, 96 route/helper checks. |
| `pnpm test:multi-stripe-routing` | PASS | Logic coverage; not a substitute for two real connected Stripe accounts. |
| Reporting regression suite | PASS/PARTIAL | Logic suite and CI steps passed; authenticated browser/API tail skipped without cookies. |
| Mobile smoke suite | PASS/PARTIAL | Route/auth logic passed; preview role flows skipped without mobile credentials/subdomain env vars. |
| Booking/payment/subscription tests | PARTIAL | Booking-flow config logic now covers separate single/subscription/pack offers, class overrides, legacy config, pricing, and vault embed settings. Vault embed static guard covers `/embed/vault`, workspace embed-code exposure, section toggles, disabled state, and empty state. Local/preview app reachable; full payment/subscription assertions skipped because default tenant `zenith` was absent. |
| Forms lifecycle/evidence tests | PASS/PARTIAL | Local form evidence/hash/signing immutability, on-demand evidence PDF export, private PDF artifact pathing/upload attempt, standalone evidence verification, form audit metadata, same-origin POST, and throttling logic passed; audit SQL rollout and live durable storage/provider QA remain TODO. |
| Marketing/automation tests | PASS/PARTIAL | Local review automation and mobile segment tests passed; live delivery/reply stop behavior still needs providers. |
| Store/payment tests | PASS/PARTIAL | Inventory and reservation tests passed; live payment checkout/receipts still need Stripe/provider QA. |
| `pnpm typecheck` | PASS | Local and PR #185 CI. |
| `pnpm --dir mobile typecheck` | PASS | Local and PR #185 CI. |
| `pnpm lint` | PASS | 0 errors and 0 warnings after warning-baseline cleanup. |
| `pnpm --dir mobile lint` | PASS | Local and PR #185 CI. |
| `pnpm build` | PASS | Local and PR #185 CI. |
| `swift test` | PASS | 2 feature availability tests. |
| `swift build` | PASS | Native foundation package. |
| `xcodebuild ... iOS Simulator` | BLOCKED/PARTIAL | GitHub-hosted `iOS Native Smoke` passed the Swift package and simulator app build on PR #185. Fresh local rerun on 2026-05-14 is blocked by this Mac's CoreSimulator/Xcode platform mismatch (`CoreSimulator is out of date`; iOS 26.5 platform not installed). |
| `git diff --check` | PASS | Local integrated branch. |

## Phase Audit

| Phase | Prompt requirement | Evidence | Status |
| --- | --- | --- | --- |
| 1 | HQ/studio/demo feature visibility and direct route/API/mobile coverage | Feature-gate matrix expanded to route/helper checks; demo-specific visibility resolver and regression coverage exist. Staging SQL is now applied; browser/staging QA still needs to prove demo visibility does not leak. | PARTIAL |
| 1 | SQL/RLS verifier, standalone SQL, public table RLS | `pnpm db:verify:sql-rls` now passes against staging after the approved SQL rollout; public-table RLS/grant checks report 119 public tables checked, 0 public tables missing RLS, and 0 flagged anon/authenticated grants. Production URL still needs explicit run before production rollout. | PASS/PARTIAL |
| 2 | Booking flow settings, timezone consistency, waitlist, credits, cancellation | Timezone, cancellation, waitlist notification, mobile cancellation logic, structured client cancellation previews, payment-currency cancellation email formatting, and React Native credit-vs-web-checkout schedule actions are covered locally. Browser, email/SMS, Stripe refund, profile credit movement, real-device mobile booking, and full credit UX staging QA remain. | PARTIAL |
| 3 | Clients, profiles, inbox, communications | Client profile thread targeting and inbox formatting tests pass. Real inbound replies, unread browser behavior, and provider delivery remain. | PARTIAL |
| 4 | Forms, waivers, signing, legal evidence | Template lifecycle/signing/evidence hash, JSON export, generated PDF export, private artifact upload attempt, signed-copy PDF link, standalone evidence verifier, same-origin/throttling guards, studio sender routing regression, and app-level audit event writes exist. Audit SQL rollout, live durable storage verification, and live Resend delivery remain incomplete. | PARTIAL |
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
| SQL/RLS rollout | Demo feature visibility SQL, marketing consent SQL, and form audit-event SQL are applied and verified on staging. Production verifier run is not complete and production was not touched. | Rerun `pnpm db:verify:sql-rls` against staging after PR #185 merges to `staging`; run against production only after explicit production rollout approval. |
| Provider/device preflight | Strict provider/device preflight is blocked until required env and evidence flags are present. | Run `pnpm qa:provider-preflight:report` to list exact missing credentials, dashboards, devices, role QA, and smoke sign-offs; strict `pnpm qa:provider-preflight` must pass before final sign-off. |
| Stripe payments/webhooks | Real deployed webhook success/refund/subscription reconciliation, plus two connected test accounts by location/currency. | Provide/create two Stripe connected test accounts, webhook secrets for staging, and valid test tenant. |
| Resend email | Real delivery, inbound replies, resend signed copy, and reply-to inbox behavior. | Provide staging Resend domain/inbound config and test inboxes. |
| Twilio SMS | Real send/reply behavior and waitlist/cancellation SMS notifications. | Provide Twilio staging credentials and test phone numbers. |
| Instagram/TikTok | OAuth, webhooks, auto-DM, AI replies, provider failure handling. | Provide live provider app credentials/webhook setup. |
| Expo push | Push token registration and tap routing on physical devices. | Provide EAS/device setup and push credentials. |
| React Native devices | Owner/teacher/client on iPhone and Android. | Run EAS preview builds and physical device QA. |
| Swift devices | Real iPhone, TestFlight/private distribution. | Run archive/signing/TestFlight or private distribution with device. |
| Staging authenticated browser QA | HQ, owner, teacher, client, demo, mobile web, embed user. | Provide cookies/credentials for staging or a seeded valid tenant. |
| Production smoke | Homepage, auth roles, booking payment, forms, store, marketing, inbox, reports, feature toggles, mobile bootstrap, provider webhooks, 24h logs. | Only run after staging/provider/device gates are complete and production SQL/RLS is verified. |
