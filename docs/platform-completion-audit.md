# Platform Completion Audit

Date: 2026-05-14
Branch: `codex/platform-completion-integration`
PR: https://github.com/seelobuilds-bit/pilates-v4/pull/185

This audit maps the full platform-completion prompt to concrete evidence. It is not a production sign-off. The goal is not complete until every item is either implemented and verified at the required level, or explicitly accepted as blocked with the missing credential, device, account, provider setup, or follow-up action.

Detailed prompt-to-artifact checklist and mandatory resume rules: `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md`.

## Current Verdict

Status: NOT COMPLETE.

Reason: PR #185, PR #186, and PR #187 have been merged into `staging`; post-merge staging SQL/RLS verification passed, authenticated HQ/owner/teacher/client/mobile API smoke passed where credentials are available, Resend delivery to approved inboxes passed, and dual-location GBP/EUR Stripe test-mode booking/refund/webhook/recurring/manual-charge/non-refundable-cancellation certification passed. The goal is still not complete because production/main remain unapproved, migration exports are missing, Twilio/TikTok/mobile-device/Apple/Swift physical QA are explicitly skipped for now, Instagram still needs provider-dashboard OAuth/webhook/manual behavior evidence if launch-critical, and several provider/manual/browser checks remain partial rather than production-grade.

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
| Complete staging QA | Post-merge staging SQL/RLS rerun, staging role credentials, test tenant data, provider setup or explicit skips. Mobile/device/Swift physical QA is skipped for now. |
| Certify dual GBP/EUR studio | NI/GBP and Ireland/EUR locations, two charges-enabled Stripe connected test accounts, location/account assignments, default/fallback review, staging webhook secret/events, test payment method, Stripe dashboard evidence, and approval for test-mode payments only. |
| Start production/main work | Explicit production/main approval, current staging/provider/Stripe gates passed or explicitly blocked/futured, production SQL/RLS approval/access, env verification, deploy/smoke/monitoring approval, and later PR #184/main approval. |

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

## 2026-05-15 Staging Continuation Evidence

| Requirement | Evidence | Status |
| --- | --- | --- |
| PR #185 staging merge | PR #185 is merged into `staging` at `a4f099ff31e88a0d42d9f8260ef59fded0b2a318`; merge-time `quality`, Vercel, Vercel Preview Comments, and GitHub `iOS Native Smoke` checks were green. | PASS |
| Staging deployment | Vercel Preview alias `https://pilates-v4-git-staging-soulflow.vercel.app` is Ready and points to deployment `dpl_4zb77JavsUujkuc1dM7GYemNv4fp`. | PASS |
| Post-merge SQL/RLS | `SQL_RLS_DATABASE_URL="$SUPABASE_STAGING_DIRECT_URL" pnpm db:verify:sql-rls` passed: 25 standalone SQL files, 119 public tables, 0 public tables with RLS disabled, 0 flagged anon/authenticated grants. | PASS |
| Core/public booking smoke | `pnpm test:smoke` passed against staging; `TEST_BOOKING_SUBDOMAIN=current-demo-admin pnpm test:booking` passed public catalog/create/confirm/subscription/cancel/order auth-boundary checks. | PASS |
| Post-docs-push staging sanity | After docs commit `bb76bc29` was pushed to `staging`, staging SQL/RLS, public smoke, and booking/payment/subscription guard smoke were rerun against the staging alias and passed. | PASS |
| Authenticated owner/studio/reporting smoke | Owner flow smoke passed 6/6 and studio-content smoke passed 12/12. Strict authenticated reporting regression smoke against deployed staging now passes with refreshed owner/teacher cookies, data required, integrity required, and no skips: 24 passed, 0 failed, 0 skipped. | PASS |
| Authenticated mobile API smoke | Synthetic `current-demo-admin` owner, teacher, and client credentials passed `pnpm test:smoke:mobile` against staging with 33 passed, 0 failed, 0 skipped. The latest rerun required a staging-only demo owner/teacher credential refresh and then passed 33/0/0. Physical builds/devices remain skipped. | PASS/PARTIAL |
| HQ onboarding/API access | HQ-authenticated API smoke returned 200 for settings, studios, users, sales leads, leaderboards, onboarding manifest, and stripe-accounts. Fresh current-route HQ API smoke also returned 200 for the same areas. HQ onboarding manifest API reports multi-Stripe ready with GBP and EUR accounts, and the CLI app-package artifact generation now includes those same accounts. | PASS/PARTIAL |
| Dual GBP/EUR Stripe | Created charges-enabled test connected accounts `acct_1TXLFIJz0l5vhl75` GBP/GB and `acct_1TXLFRJw6CeZq6W1` EUR/IE, mapped them to QA locations, created deployed GBP/EUR booking PaymentIntents, confirmed them with test card, confirmed bookings, refunded both, and verified webhook reconciliation to `REFUNDED` payments and `CANCELLED` bookings. | PASS |
| Dual-currency reporting filters | Added staging GBP/EUR report probes. Earlier June 2026 reports returned 200 for both QA locations before those bookings were repurposed for no-refund cancellation QA. A fresh EUR staging fixture on 2026-05-15 created PaymentIntent `pi_3TXRTxJw6CeZq6W11WAr6Qct`, booking `cmp7betes0008xhe47yajamc0`, and payment `cmp7bepgk0005xhe4gsmlc28l` on connected account `acct_1TXLFRJw6CeZq6W1`; the 30-day EUR report and Ireland/EUR location filter now return revenue `75` with 1 revenue drilldown row, and owner browser report QA showed `€75.00`. Fresh 2026-05-16 probes also confirmed GBP revenue `13255`, internal combined total `13330`, GBP store order `ORD-20260515-5N2TDL` scoped to account `acct_1TXLFIJz0l5vhl75`, no GBP store rows in the EUR revenue drilldown, and one no-refund cancellation row per currency. Combined presentation QA passed because the owner UI exposes `GBP` and `EUR` options only, with no all-currency dropdown option; the raw `currency=all` API total remains internal/non-UI. | PASS |
| Resend email | Resend domain `notify.thecurrent.app` is verified; owner marketing test-send, form request email, signed-copy email, and booking confirmation emails delivered to approved inboxes. Signed inbound Resend webhook created inbound message `cmp72f5jb0005rh6la6myl32g` and cancelled pending automation job `cmp72ekiy0005apuznmxoxy6t`; true mailbox-to-Resend body fetch remains manual/provider partial. | PASS/PARTIAL |
| Forms evidence/storage | Live staging form request `cmp6y98h00013rvtk5amvy9fa` was emailed, opened, signed, stored in private `uploads-private`, exported as verified JSON/PDF, and recorded request/open/sign/store/copy/export audit events. | PASS |
| Supabase storage | Vercel Preview env has storage variables; Supabase Storage API shows public `uploads` and private `uploads-private` buckets, with `uploads-private` marked non-public. Live signed-form PDF stored in the private bucket. | PASS |
| Instagram provider config | Authenticated `/api/social-media/providers/status` returned Instagram ready with no missing env, webhook token configured, QStash follow-up config ready, and trending library content present. Staging Preview branch env now returns studio and teacher OAuth-start authorize URLs with client ID, signed state, and `redirectUri=https://pilates-v4-git-staging-soulflow.vercel.app/api/social-media/oauth/callback/instagram`. TikTok remains missing and skipped. | PASS/PARTIAL |
| Cron/automation | `pnpm test:cron-inventory` passed. Staging cron auth passed for `/api/cron/leaderboards`, `/api/cron/review-requests?limit=1`, and `/api/cron/automations`. The automation runner processed 0 due jobs and sent nothing. Signed inbound Resend webhook reply-stop cancelled pending job `cmp72ekiy0005apuznmxoxy6t`. | PASS/PARTIAL |
| Forms/store logic | `pnpm test:forms:evidence`, `pnpm test:forms:evidence-storage`, `pnpm test:forms:audit`, `pnpm test:store:inventory`, `pnpm test:store:inventory-reservations`, `pnpm test:store:checkout`, `pnpm test:store:fulfillment`, and `pnpm test:booking:add-ons` passed. | PASS/PARTIAL |
| Store checkout success/expiry | Public store checkout created a GBP Stripe Checkout Session for QA product `cmp6ybj970005k0ui0i33cvau`; expiring one session reconciled order `cmp6ybo6f001jrvtk0gff7z4b` to `CANCELLED` and payment `cmp6yboiz001nrvtkmtuspz5j` to `FAILED`. Hosted Checkout success now also passes: order `ORD-20260515-5N2TDL` / `cmp72o3ub0004furo0oj5p5qe` reconciled to `PROCESSING` / `paid`, payment `cmp72o47m0008furo7y05iy3q` to `SUCCEEDED`, PaymentIntent `pi_3TXNj0Jz0l5vhl7518lZsC0Y`, account `acct_1TXLFIJz0l5vhl75`. Public account Orders, owner Store Orders, owner client-commerce, and fresh `/api/store` evidence all show the paid QA order, amount, status, product line, and detail/payment controls; reporting now attributes the order to GBP/Online store only. | PASS/PARTIAL |
| Booking failed payment | GBP PaymentIntent `pi_3TXLqHJz0l5vhl750vFNKXvP` was confirmed with Stripe declined-card test method; app payment `cmp6yi0n00021rvtk2g063rn6` reconciled to `FAILED`, and no booking was created. | PASS |
| Recurring booking subscription | Original staging request failed because Stripe invoice returned `confirmation_secret` without expanded `payment_intent`. The invoice-refresh fix now resolves `confirmation_secret` on the staging alias; `https://pilates-v4-git-staging-soulflow.vercel.app` created and confirmed PaymentIntent `pi_3TXMl5Jz0l5vhl751NxLuk46`, created booking `cmp70lq180008vs9wtqb6un3j`, and canceled test subscription `sub_1TXMl4Jz0l5vhl75qXK7XkO1` after verification. | PASS |
| EUR recurring subscription | EUR staging sample routed recurring subscription creation through connected account `acct_1TXLFRJw6CeZq6W1`, PaymentIntent `pi_3TXMpvJw6CeZq6W11HooNFaB`, app payment `cmp70rzjs000fvs9wxe2fycyg`, and booking `cmp70s60p000jvs9w07ayee52`; test subscription `sub_1TXMpvJw6CeZq6W1rnAlnr4Z` was canceled after verification. | PASS |
| Class pack and credit booking | Staging 5-pack purchase created PaymentIntent `pi_3TXMrjJz0l5vhl751t1SPEB7`, payment `cmp70uchf000vvs9w3d6rhhhk`, booking `cmp70ugkf000yvs9ws55amavv`, and moved approved test client credits 0 -> 4. Credit booking `cmp70vtoa0011vs9wwcyhjfro` required no payment and moved credits 4 -> 3. | PASS |
| Card-on-file manual charges | PR #187 fixed card-on-file confirmation by passing the connected-account customer's saved/default card to Stripe. PR #187 preview and the post-merge staging alias both passed GBP and EUR manual charge checks; latest staging payments `cmp7258zu0001rh6ld0u4ax6z` GBP and `cmp7257pp0001gj6ww2jagro4` EUR are `SUCCEEDED` on their expected connected accounts. | PASS |
| Non-refundable cancellation | Public client cancellation route passed for GBP booking `cmp6y07zq000rrvtkzl7l3w6b` and EUR booking `cmp6y0l4b000zrvtkor96yuy1` inside the 12-hour window. Both returned `NO_REFUND`, left payments `SUCCEEDED`, and kept account/currency attribution. | PASS |
| Instagram webhook safety | Staging webhook verification returned 200 with the expected challenge for the configured token; invalid signed POST returned 401. Real Instagram OAuth/dashboard behavior remains partial. | PASS/PARTIAL |

## 2026-05-16 Current Staging Evidence

| Requirement | Evidence | Status |
| --- | --- | --- |
| Current staging deployment | Latest inspected `staging` commit was `ff01dc33`; `https://staging.thecurrent.app` pointed to Ready deployment `dpl_BBdE5AS9LWVawRpSiNTnh2Ywuuf6`, and root plus demo routes returned 200 without Prisma/runtime markers. | PASS |
| Current GitHub checks | GitHub `Reporting Smoke` and `iOS Native Smoke` were green for `ff01dc33`; `CI` was still in progress when this evidence was recorded. | PASS/PARTIAL |
| Current SQL/RLS | `pnpm db:verify:sql-rls` passed again against staging via the Vercel Preview database URL: 25 SQL files, 119 public tables, 0 disabled RLS tables, 0 flagged grants. Production was not touched. | PASS |
| Current web/API smoke | Public smoke, public/client/embed route smoke, authenticated owner flow 6/0/0, studio-content 12/0/0, HQ pages/APIs, authenticated mobile API 33/0/0, and browser role sweep for owner/teacher/client/tenant vault embed passed on `https://staging.thecurrent.app`. Tenant vault embed evidence uses `/current-demo-admin/embed/vault`; the stale global-style `/embed/vault?studio=current-demo-admin` resolves `subdomain=embed` and should not be used. | PASS |
| Current provider setup | Stripe GBP/EUR connected accounts are active/charges-enabled/details-submitted and mapped to QA locations; the staging Stripe webhook includes every event handled by the route; Resend `notify.thecurrent.app` is verified; Supabase `uploads-private` is non-public; cron auth blocks anonymous requests and returns 200 when authorized. | PASS/PARTIAL |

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
| `docs/studio-branding-app-foundation.md` | Read during initial inspection; HQ app package generation improved, and a staging-env demo package was generated to `/tmp` with manifest/assets/Expo env/Swift config/release brief. Real launch package still needs final studio data. | PASS/PARTIAL |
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
| Reporting regression suite | PASS | Logic suite and CI quality steps passed. Strict authenticated staging rerun with refreshed owner/teacher cookies, data required, integrity required, and skip failure enabled passed 24/0/0. Latest inspected draft PR #184 dedicated Reporting Smoke workflow still has a timeout failure from stale/short-lived CI auth, but PR #184/main is out of scope. |
| Mobile smoke suite | PASS/PARTIAL | Route/auth logic passed; preview role flows skipped without mobile credentials/subdomain env vars. |
| Booking/payment/subscription tests | PASS/PARTIAL | Booking-flow config logic covers separate single/subscription/pack offers, class overrides, legacy config, pricing, and vault embed settings. Staging single booking success/refund/failure paths, GBP/EUR recurring subscriptions, 5-pack purchase, credit booking, and hosted store Checkout success/expiry pass on `current-demo-admin`. |
| Forms lifecycle/evidence tests | PASS/PARTIAL | Local form evidence/hash/signing immutability, on-demand evidence PDF export, private PDF artifact pathing/upload attempt, standalone evidence verification, form audit metadata, same-origin POST, and throttling logic passed; staging audit SQL, live durable private storage, form request delivery, and signed-copy delivery now pass. Production rollout and legal/manual review remain. |
| Marketing/automation tests | PASS/PARTIAL | Local review automation and mobile segment tests passed; staging cron auth passed; signed inbound Resend webhook reply-stop behaviour passed. True mailbox-to-Resend body fetch and SMS provider delivery remain partial/skipped. |
| Store/payment tests | PASS/PARTIAL | Inventory and reservation tests passed; deployed hosted Stripe Checkout success and expiry both reconcile through staging. Manual profile/order browser review remains useful. |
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
| 1 | HQ/studio/demo feature visibility and direct route/API/mobile coverage | Feature-gate matrix expanded to route/helper checks; demo-specific visibility resolver and regression coverage exist. Staging SQL is applied, and reversible staging QA proved demo-only Store visibility does not leak to a non-demo studio: `current-demo-admin` was hidden while `reformed-ukauseed1` stayed enabled, then settings were restored. | PASS/PARTIAL |
| 1 | SQL/RLS verifier, standalone SQL, public table RLS | `pnpm db:verify:sql-rls` now passes against staging after the approved SQL rollout; public-table RLS/grant checks report 119 public tables checked, 0 public tables missing RLS, and 0 flagged anon/authenticated grants. Production URL still needs explicit run before production rollout. | PASS/PARTIAL |
| 2 | Booking flow settings, timezone consistency, waitlist, credits, cancellation | Timezone, cancellation, waitlist notification, mobile cancellation logic, structured client cancellation previews, payment-currency cancellation email formatting, and React Native credit-vs-web-checkout schedule actions are covered locally. Browser, email/SMS, Stripe refund, profile credit movement, real-device mobile booking, and full credit UX staging QA remain. | PARTIAL |
| 3 | Clients, profiles, inbox, communications | Client profile thread targeting and inbox formatting tests pass. Real inbound replies, unread browser behavior, and provider delivery remain. | PARTIAL |
| 4 | Forms, waivers, signing, legal evidence | Template lifecycle/signing/evidence hash, JSON export, generated PDF export, private artifact upload attempt, signed-copy PDF link, standalone evidence verifier, same-origin/throttling guards, studio sender routing regression, and app-level audit event writes exist. Audit SQL rollout, live durable storage verification, and live Resend delivery remain incomplete. | PARTIAL |
| 5 | Marketing, reviews, Growth Academy, social | Multi-segment/mobile segment, review automation logic, support conversations, and registration tests pass. Live email/SMS delivery, replies, provider OAuth/webhooks, TikTok Shop remain blocked/TODO. | PARTIAL |
| 6 | Store, commerce, products, payments, currency, Tap to Pay | Product/inventory/reservation logic implemented and tested. Public checkout/payment success/failure, receipts, stock through live payment, and native Tap to Pay remain blocked/TODO. | PARTIAL |
| 7 | Multi-Stripe accounts and routing | Account-scoped customer logic and routing tests pass. Staging now has two charges-enabled connected test accounts, deployed webhook reconciliation, dual GBP/EUR booking payments, refunds, and authenticated mobile API smoke. Subscription/failure/store checkout paths and manual report comparison remain partial. | PASS/PARTIAL |
| 8 | Reporting, dashboard, analytics, leaderboards | Reporting logic/CI regression steps pass; leaderboard ordering stable. Authenticated report smoke, drilldown UX, performance targets, and staging data accuracy remain. | PARTIAL |
| 9 | React Native / Expo | Mobile typecheck/lint and route/auth smoke pass. EAS builds, push delivery, and physical iPhone/Android QA remain blocked. | PARTIAL |
| 10 | Swift iOS | Swift bootstrap/navigation feature gates, test target, build, and simulator build pass. Real iPhone/TestFlight/private distribution QA remains blocked. | PARTIAL |
| 11 | HQ onboarding and app generation | Manifest/app package artifact readiness improved, dry-run tested, and staging-env demo artifact generation passed into `/tmp/pilates-current-demo-app-prep-20260516-fixed` with app package ready, no validation errors, payment readiness true, and both GBP/EUR Stripe test connected accounts included. Real launch studio artifact generation, native builds, and release packet attachment remain future/manual. | PASS/PARTIAL |

## Provider, Device, And Production Blockers

| Area | Missing evidence | Required next action |
| --- | --- | --- |
| SQL/RLS rollout | Demo feature visibility SQL, marketing consent SQL, and form audit-event SQL are applied and verified on staging. Production verifier run is not complete and production was not touched. | Rerun `pnpm db:verify:sql-rls` against staging after PR #185 merges to `staging`; run against production only after explicit production rollout approval. |
| Latest staging SQL/RLS rerun | `pnpm db:verify:sql-rls` was rerun with `SQL_RLS_DATABASE_URL` forced to the staging direct URL after the latest reporting-timeout workflow tune. It passed with 25 standalone SQL files checked, 119 public tables checked for RLS, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. | No staging SQL action needed now; production remains blocked until explicit production approval. |
| Provider/device preflight | Strict provider/device preflight is blocked until required env and evidence flags are present. | Run `pnpm qa:provider-preflight:report` to list exact missing credentials, dashboards, devices, role QA, and smoke sign-offs; strict `pnpm qa:provider-preflight` must pass before final sign-off. |
| GitHub PR-based Reporting Smoke | The `staging` -> `main` launch-readiness Reporting Smoke workflow reached report pages, seeded-data checks, and studio consistency checks, then failed from the shared 15-second HTTP timeout at the integrity phase on `7e5b2b21`. Deployed-staging strict reporting passes 24/0/0 with refreshed cookies. After the workflow was tuned to `TEST_HTTP_TIMEOUT_MS=45000`, fresh GitHub reruns on `be8c1679` passed for Reporting Smoke, CI, and iOS Native Smoke. | The PR-based reporting timeout is no longer a current blocker. Do not merge PR #184/main without explicit approval. |
| Stripe payments/webhooks | Dual GBP/EUR deployed booking payment, confirmation, refund, failed-payment, recurring subscription create/confirm, store Checkout success/expiry, and webhook reconciliation passed in test mode. | Production/live accounts remain production-only. |
| Resend email | Verified domain, marketing test-send, booking confirmations, form request, and signed-copy delivery passed to approved inboxes. Signed inbound webhook/reply-stop behavior passed; true mailbox-to-Resend body fetch remains partial. | Use only approved test inboxes for any remaining real-mailbox checks. |
| Twilio SMS | Real send/reply behavior and waitlist/cancellation SMS notifications are skipped for now. | Future goal unless Charlie brings Twilio back into scope and provides staging credentials/test numbers. |
| Instagram/TikTok | Instagram env/provider status is ready and OAuth-start reaches Instagram with the current staging callback. OAuth completion, webhook event delivery, auto-DM, and manual dashboard behavior remain partial without Meta/provider dashboard access. TikTok is skipped for now. | If Instagram is launch-critical, confirm the current staging callback in Meta dashboard allowed redirects, then verify real Instagram dashboard/OAuth/webhook behavior; keep TikTok future/skipped. |
| Expo push | Push token registration and tap routing on physical devices. | Provide EAS/device setup and push credentials. |
| React Native devices | Owner/teacher/client on iPhone and Android. | Run EAS preview builds and physical device QA. |
| Swift devices | Real iPhone, TestFlight/private distribution. | Run archive/signing/TestFlight or private distribution with device. |
| Staging authenticated browser QA | HQ/owner/teacher/client API smoke, owner/studio/reporting smoke, and demo feature visibility non-leakage checks passed. Manual browser/embed/device visual QA remains partial. | Continue manual/browser checks where useful; mobile builds/devices remain skipped. |
| Production smoke | Homepage, auth roles, booking payment, forms, store, marketing, inbox, reports, feature toggles, mobile bootstrap, provider webhooks, 24h logs. | Only run after staging/provider/device gates are complete and production SQL/RLS is verified. |
