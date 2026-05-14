# Platform Completion Prompt-To-Artifact Checklist

Date: 2026-05-14
Branch: `codex/platform-completion-integration`
PR: https://github.com/seelobuilds-bit/pilates-v4/pull/185

This is the granular closeout map for the active platform-completion goal. It maps the original prompt requirements to concrete evidence, current state, and the exact meaning of "done".

This is not a production sign-off. The goal remains not complete until every row is either verified at the required level or deliberately accepted as blocked with the missing human, credential, provider, device, or account action.

Status values:

- PASS: implemented and covered by local, CI, staging, or documented evidence at the stated level.
- PARTIAL: implementation or automated coverage exists, but the prompt's full end-to-end standard is not met.
- BLOCKED: needs credentials, devices, provider dashboards, accounts, production approval, or human action.
- FUTURE: useful, but intentionally outside the current goal after explicit product decision.

## Resume Protocol / No-Loop Rules

Use this section when manually resuming the active platform-completion goal. The purpose is to move only toward real launch-readiness gates, not to create more meta-work.

1. Continue the goal only on real launch-readiness gates: staging merge readiness, staging SQL/RLS verification, authenticated staging QA, provider QA, real-device QA, dual-location GBP/EUR Stripe certification, or production readiness after explicit approval.
2. Do not keep creating extra docs, checklists, audit maps, or evidence files unless a real gate changes state.
3. Do not repeat checks unless code, config, SQL, branch head, provider setup, credentials, or target environment changed.
4. Do not push documentation-only commits unless they record a real completed gate or correct materially wrong launch-readiness evidence.
5. Do not trigger GitHub Actions unnecessarily. In particular, avoid pushing doc-only churn while the goal is blocked by external inputs.
6. If a step requires user approval, credentials, provider setup, Stripe accounts, staging accounts, real devices, production approval, or manual QA, record that blocker clearly, skip that item for now, and continue to the next unblocked real goal item.
7. Do not stop at the first blocker. Continue until every unblocked real launch-readiness item has either been completed or verified as already complete.
8. If PR #185 is ready for manual preview or staging merge approval, record that approval as a blocker, continue any other unblocked preparation work, and include it in the consolidated blocker report.
9. If all Codex-owned work is done and only provider/manual work remains, report the goal as blocked by external inputs instead of continuing to loop.
10. The goal is only complete when every checklist row is PASS, or explicitly accepted as BLOCKED/FUTURE by the user.
11. Production and `main` work are forbidden until explicitly approved.

## Priority Order On Resume

1. Wait for PR #185 checks to be green, then confirm latest status, head commit, mergeability, and checks.
2. Confirm PR #185 preview/manual review status.
3. If the user approves preview and staging merge, merge PR #185 into `staging` only.
4. After merge, rerun staging SQL/RLS verification.
5. Run staging-safe validation.
6. Run authenticated staging QA if credentials are available.
7. Run dual-location GBP/EUR Stripe QA if two connected test accounts and webhook credentials are available.
8. Run Resend/Twilio/provider QA only if credentials are available.
9. Run mobile/device QA only if devices, EAS access, or TestFlight/private distribution access is available.
10. For unavailable credentials, provider setup, Stripe/test accounts, staging accounts, devices, manual QA, or approvals, record the blocker, skip that item, and continue through the remaining unblocked real goal work.
11. When no unblocked work remains, give one consolidated blocker report instead of looping on extra docs, checklists, audit files, repeated checks, or tiny polish tasks.

## Blocker Handoff Format

When all unblocked work is complete, report blockers grouped by:

- Approval needed
- Credentials needed
- Provider setup needed
- Stripe/test accounts needed
- Device/manual QA needed
- Production approval needed

For each blocker, report only:

- What is blocked
- Why it is blocked
- What exact credential, account, device, or approval is needed
- What command or check will run once available
- Whether the goal should remain paused
- Whether anything is safe to merge now
- Whether production remains untouched

## Do Not Do

- Do not touch production.
- Do not touch `main`.
- Do not apply production SQL.
- Do not merge PR #184.
- Do not merge PR #185 without user approval.
- Do not run live payments.
- Do not send real marketing, email, or SMS.
- Do not delete branches, worktrees, or files.
- Do not keep adding docs or checklists just because the goal is blocked.

## Current Head And Guardrails

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Work from staging, not main | PR #185 targets `staging`; branch is `codex/platform-completion-integration`. | PASS | Keep PR #185 targeting `staging`; do not merge to `main` first. |
| Keep PR #184/main untouched | PR #184 remains `staging` -> `main`; no main merge performed. | PASS | Only revisit after PR #185 is merged to `staging` and staging is revalidated. |
| Do not delete unrelated branches/worktrees/files | `codex/preview-homepage`, `feature/nyp-custom-embed-theme`, worktrees, and `figma-instagram-grid.js` are preserved. | PASS | Continue preserving unless user explicitly approves cleanup. |
| Current PR health | PR #185 `quality`, Vercel, Vercel Preview Comments, and Swift package/simulator CI pass on current head. | PASS/PARTIAL | Green PR is necessary but not sufficient for launch; provider/device/manual gates remain. |
| Production untouched | Production SQL/RLS, deployment, and smoke were not run. | PASS | Do not touch production until staging/provider/device gates pass and user explicitly approves. |

## Named Files And Docs

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| `docs/current-software-qa-matrix.md` | Updated with local/CI/staging SQL evidence and blockers. | PASS | Keep updated after every staging/provider/device pass. |
| `docs/plain-english-brain-dump-backlog.md` | Used to distinguish product backlog from current launch blockers. | PASS/PARTIAL | Reconcile again after provider QA so future items are cleanly separated. |
| `docs/sign-off-report.md` | Explicitly says this is not production sign-off. | PASS/PARTIAL | Convert to launch sign-off only after staging, providers, devices, and production smoke. |
| `docs/sql-rollout-checklist.md` | SQL/RLS rollout and verifier coverage documented. | PASS/PARTIAL | Rerun after PR #185 merges to `staging`; production only after approval. |
| `docs/platform-completion-cluster-plan.md` | Cluster structure inspected and executed through integration branch. | PASS/PARTIAL | No further cluster splitting needed unless new implementation work starts. |
| Mobile release docs | `docs/mobile-private-apps.md`, `docs/mobile-private-release-runbook.md`, and `docs/mobile-compliance-checklist.md` inspected. | PARTIAL | Must be completed with EAS builds, devices, store/private release setup. |
| Swift foundation docs | `docs/swift-ios-foundation.md` records Swift bootstrap/navigation foundation. | PASS/PARTIAL | Add real-device/TestFlight evidence when available. |
| Studio app foundation docs | `docs/studio-branding-app-foundation.md` inspected; app package dry-runs pass. | PARTIAL | Attach real studio launch artifacts after onboarding data is final. |
| Dual-location Stripe runbook | `docs/dual-location-gbp-eur-stripe-qa-runbook.md` created and linked. | PASS/PARTIAL | Execute it on staging with two real connected Stripe test accounts. |
| Local QA evidence ledger | `docs/platform-completion-local-qa-evidence-2026-05-14.md` records latest local/preview evidence. | PASS/PARTIAL | Append provider/device/staging-auth evidence later. |

## Required Local Commands And CI Gates

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| `pnpm exec prisma validate` | Passed locally and in PR #185 CI. | PASS | Rerun after schema changes. |
| `pnpm typecheck` | Passed locally and in PR #185 CI. | PASS | Rerun after TypeScript changes. |
| `pnpm lint` | Passed locally and in PR #185 CI. | PASS | Rerun after code changes. |
| `pnpm build` | Passed locally and in PR #185 CI. | PASS | Rerun before merge/release. |
| `pnpm --dir mobile typecheck` | Passed locally and in PR #185 CI. | PASS | Rerun after mobile changes. |
| `pnpm --dir mobile lint` | Passed locally and in PR #185 CI. | PASS | Rerun after mobile changes. |
| `pnpm test:feature-gates` | Passed locally and in CI. | PASS/PARTIAL | Still needs authenticated browser role sweep. |
| `pnpm test:multi-stripe-routing` | Passed locally and in CI. | PASS/PARTIAL | Still needs two real connected Stripe accounts and webhooks. |
| Full reporting regression suite | Reporting tests and CI quality pass. | PASS/PARTIAL | Still needs authenticated staging known-dataset browser/API QA. |
| Mobile smoke suite | Local/preview invalid-token and route smoke pass; role checks skip without credentials. | PARTIAL | Provide mobile role credentials/tokens and run on staging. |
| Booking/payment/subscription tests | Booking flow, currency, cancellation, add-on, and multi-Stripe logic pass. | PARTIAL | Real Stripe checkout, subscription, refund, and webhook QA still required. |
| Forms lifecycle tests | Evidence, audit, storage-path, and public security tests pass. | PASS/PARTIAL | Live storage and Resend delivery remain. |
| Marketing/automation tests | Editor, templates, reachability, test-send logic, review automation pass. | PASS/PARTIAL | Real email/SMS delivery and reply stop behavior remain. |
| Store/payment tests | Inventory, reservations, checkout, fulfillment tests pass. | PASS/PARTIAL | Live Stripe checkout and webhook reconciliation remain. |
| `git diff --check` | Passed after latest doc edits. | PASS | Rerun before every commit. |
| PR #185 CI | `quality`, Vercel, Vercel Preview Comments, and Swift CI pass. | PASS/PARTIAL | Check again after every push and before merge. |

## Staging Database / SQL / RLS

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Apply demo feature visibility SQL | `prisma/sql/add_demo_feature_visibility_config.sql` applied to staging only. | PASS | Reverify after merge to `staging`; production later only with approval. |
| Apply marketing consent SQL | `prisma/sql/add_client_marketing_consent.sql` applied to staging only. | PASS | Reverify after merge to `staging`; production later only with approval. |
| Apply form audit events SQL | `prisma/sql/add_client_form_audit_events.sql` applied to staging only. | PASS | Reverify after merge to `staging`; production later only with approval. |
| Fix `PlatformSetting.demoFeatureVisibilityConfig` P2022 on staging | Staging SQL applied and Prisma validate/SQL rollout coverage passed. | PASS/PARTIAL | Confirm through PR #185 preview authenticated paths after merge/credentials. |
| Standalone SQL coverage | `pnpm test:sql-rollout-coverage` passes. | PASS | Keep every `prisma/sql/add_*.sql` in verifier/checklist. |
| Public table RLS | Staging verifier checked 119 public tables with 0 RLS disabled and 0 flagged grants. | PASS/PARTIAL | Rerun against staging after PR #185 merge; production later only with approval. |
| Production SQL/RLS | Production was not touched. | BLOCKED | Needs explicit production approval and production DB URL. |

## Phase 1: Platform Safety And Feature Visibility

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| HQ global toggles | Feature gate matrix and runtime checks pass. | PASS/PARTIAL | Authenticated browser role sweep proves all hidden/blocked. |
| Per-studio toggles | Marketing/social studio-off runtime checks pass. | PASS/PARTIAL | Authenticated owner/teacher/client/mobile checks on staging. |
| Demo-account feature visibility | Demo visibility config, resolver, SQL, and tests exist. | PASS/PARTIAL | Staging demo and live-studio browser QA proves no leakage. |
| Reports visibility | Feature-gate tests and mobile/report route guards. | PASS/PARTIAL | Authenticated web/mobile role QA. |
| Inbox visibility | Teacher inbox disable and mobile gates covered. | PASS/PARTIAL | Real inbox send/read/unread QA. |
| Community visibility | Feature gate/source coverage. | PASS/PARTIAL | Authenticated browser/mobile sweep. |
| Leaderboards visibility | Feature/source coverage and presentation tests. | PASS/PARTIAL | Browser contrast/layout QA. |
| Marketing visibility | Feature/API/mobile gates and marketing tests. | PASS/PARTIAL | Real provider delivery and browser QA. |
| Social visibility | Feature gates hide surfaces; provider env missing. | PARTIAL/BLOCKED | Instagram/TikTok credentials and OAuth/webhook QA. |
| Forms visibility | Global forms-off API/mobile checks and SQL applied. | PASS/PARTIAL | Authenticated browser and live send/sign QA. |
| Store visibility | Route/mobile/store tests pass. | PASS/PARTIAL | Live checkout and browser QA. |
| Vault visibility | Vault embed and mobile vault wiring covered. | PASS/PARTIAL | Browser QA with real vault courses/plans. |
| Class-flow visibility | Teacher contribution gates covered. | PASS/PARTIAL | Teacher browser/mobile visual QA. |
| Booking/waitlist/reviews/payments/subscriptions/mobile links | Local route/helper/mobile gates covered. | PASS/PARTIAL | Authenticated role and provider-backed staging QA. |
| Direct API access blocked when disabled | Feature-gate tests cover direct routes/helpers. | PASS/PARTIAL | Staging authenticated/disabled API probes. |

## Phase 2: Booking, Schedule, Waitlist, Credits, Cancellation

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Single purchases, subscriptions, class packs | `pnpm test:booking:flow-config` covers offer resolution. | PASS/PARTIAL | Browser and live Stripe checkout/subscription QA. |
| Vault/course purchases and course embeds | `pnpm test:booking:vault-embed`; `/embed/vault` exists. | PASS/PARTIAL | Browser QA with real courses and embed. |
| Dynamic booking flow by class/slot | Booking flow config tests cover class overrides. | PASS/PARTIAL | Browser QA on staging schedule/class detail. |
| Date selector/timezone consistency | `pnpm test:schedule:timezone` covers local date/DST helpers. | PASS/PARTIAL | Compare studio schedule, class detail, teacher schedule/detail, public booking, mobile, email/SMS. |
| Health note/generic note indicators | Logic/UI exists per QA matrix. | PARTIAL | Browser owner/teacher schedule QA with real flagged clients. |
| Waitlist join/claim/expiry/promotion/staff visibility | Notification and cancellation promotion logic covered. | PARTIAL | End-to-end waitlist flow with email/SMS/chat on staging. |
| Credits before/after booking/cancellation/profile/email | Mobile credit booking and cancellation policy tests pass. | PARTIAL | Real profile credit movement, refund/cancel email copy, and mobile device QA. |
| Cancellation policy and reporting attribution | Cancellation policy and reporting cancellation tests pass. | PASS/PARTIAL | Real Stripe refund/no-refund and report drilldown QA. |

## Phase 3: Clients, Profiles, Inbox, Communications

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Structured client notes | `pnpm test:client-notes` and UI/routes exist. | PASS/PARTIAL | Owner/teacher browser permission QA. |
| Compact bookings/commerce tabs | `pnpm test:client-profile:commerce` passes. | PASS/PARTIAL | Browser layout QA with real payments/subscriptions. |
| Currency display in profile commerce | Currency propagation tests pass. | PASS/PARTIAL | Multi-currency staging dataset QA. |
| Actual client chat thread and send from profile | Communications/inbox tests pass. | PASS/PARTIAL | Real inbound replies and unread clearing on staging. |
| Teacher inbox disable/quick pills/mobile spacing | Feature gate and layout tests pass. | PASS/PARTIAL | Browser/mobile visual QA and real sends. |
| Support widget avoids CTA overlap | `pnpm test:support-widget:layout` passes. | PASS/PARTIAL | Mobile viewport browser spot-check. |

## Phase 4: Forms, Waivers, Signing, Legal Evidence

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Required form fields | Builder/lifecycle evidence tests and UI exist. | PASS/PARTIAL | Browser create/send/sign QA with every field. |
| Template edit/delete freezes sent/signed forms | Forms lifecycle/evidence tests pass. | PASS/PARTIAL | Staging browser QA with profile records. |
| Send to profile/automation/signup and resend signed copy | Routes and tests partially cover send/resend. | PARTIAL | Real Resend delivery and automation/signup QA. |
| Sender domain rules | `pnpm test:email-routing` passes. | PASS/PARTIAL | Verified Resend domain/inbox QA. |
| Secure token/no double sign/admin immutability | Forms evidence tests pass. | PASS/PARTIAL | Staging sign/admin browser QA. |
| Signer metadata/timestamps | Audit/evidence tests pass. | PASS/PARTIAL | Live record inspection after staging sign. |
| Immutable snapshot, hash, audit log, PDF artifact | Forms evidence/storage/audit tests pass. | PASS/PARTIAL | Supabase private bucket upload/resend/export verification. |
| Public signing page branding/mobile | Functional path exists. | PARTIAL | Visual QA on staging/mobile. |

## Phase 5: Marketing, Reviews, Growth Academy, Social

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Campaign create/edit/detail, segments, preview, HTML, templates, test send | Marketing editor/template/reachability/test-send tests pass. | PASS/PARTIAL | Browser QA and real Resend/Twilio test send. |
| Automations stop on reply/booked and pending cancellation | Automation review tests pass. | PASS/PARTIAL | Real inbound reply and booking event on staging. |
| SMS consent/reachability | Marketing reachability and Twilio STOP logic covered locally. | PASS/PARTIAL | Real Twilio send/reply/STOP QA. |
| Reviews after X classes, anti-spam, attribution, moderation | Automation review and teacher review tests pass. | PASS/PARTIAL | Staging cron/provider delivery QA. |
| Growth Academy comments/private Ask Current/events/coaching/export | Support/Growth Academy tests cover core registration/private access. | PARTIAL | Browser UX, notifications, exports, and staff workflow QA. |
| Instagram OAuth, TikTok OAuth, auto-DM, AI replies, provider webhooks | Provider env missing; feature gates exist. | BLOCKED | Provide Instagram/TikTok app credentials and webhook setup. |
| Inspiration tagging/timestamped chronological class-flow refs | Social/inspiration work exists per QA matrix. | PARTIAL/BLOCKED | Provider-backed browser QA. |
| TikTok Shop | Not live-certified. | BLOCKED/PARTIAL | Provide TikTok Shop credentials and decide launch scope. |

## Phase 6: Store, Commerce, Products, Payments, Currency

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Studio products create/edit/archive/publish/image/variants/inventory/third-party | Store inventory tests and UI exist. | PASS/PARTIAL | Browser QA with image upload and real products. |
| Stock decrement/out-of-stock/fulfillment | Store reservation/fulfillment tests pass. | PASS/PARTIAL | Live checkout failure/success webhook QA. |
| Public store listing/detail/cart/checkout/success/failure/profile attribution | Store checkout logic passes. | PARTIAL | Real Stripe checkout and profile/order browser QA. |
| Staff purchase/card on file/in-store/manual/rollback/receipt | Routes/components exist. | PARTIAL | Staging Stripe/provider QA. |
| Booking add-ons | `pnpm test:booking:add-ons` passes. | PASS/PARTIAL | Browser and live checkout QA. |
| Currency USD/CAD/AUD/GBP/EUR/NZD/zero-decimal | `pnpm test:currency` passes. | PASS/PARTIAL | Real Stripe confirmation for GBP/EUR and zero-decimal paths. |
| True Tap to Pay | Placeholder guard exists. | BLOCKED/TODO | Implement and QA Stripe Terminal/Tap to Pay SDK path if launch-critical. |

## Phase 7: Multi-Stripe Accounts And Dual GBP/EUR Studio

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Enable multi-Stripe and add/label/disable accounts | API/settings logic exists; routing tests pass. | PARTIAL | Browser/API QA with two real connected test accounts. |
| Assign account by location/currency/default | `pnpm test:multi-stripe-routing`; dual-location runbook. | PASS/PARTIAL | Northern Ireland/GBP and Ireland/EUR staging setup with real accounts. |
| Booking/store/manual/subscription/refund/failed-payment routing | Logic coverage exists for routing and currency helpers. | PARTIAL/BLOCKED | Real Stripe payment/refund/subscription/webhook QA. |
| Account-scoped client Stripe customer | Multi-Stripe tests cover helper logic. | PASS/PARTIAL | Verify customer IDs per connected account in Stripe dashboard and DB. |
| Webhook reconciliation by account | Local webhook logic exists. | PARTIAL/BLOCKED | Deploy staging webhook and reconcile events from both accounts. |
| Reports separate location/currency and avoid silent mixing | Reporting location/currency tests pass. | PASS/PARTIAL | Known staging dataset with GBP/EUR report comparison. |
| Mobile bootstrap receives payment/location/currency | Mobile tests cover route/bootstrap helpers. | PARTIAL | React Native and Swift staging/device QA. |
| Safe to use live today | Not live-certified. | BLOCKED | Must pass `docs/dual-location-gbp-eur-stripe-qa-runbook.md` first. |

## Phase 8: Reporting, Dashboard, Analytics, Leaderboards

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Clickable drilldowns with graph/table/ranges | Reporting drilldown tests and UI wiring exist. | PASS/PARTIAL | Authenticated browser QA on staging. |
| Revenue/bookings/attendance/fill/retention/instructors/marketing/social/cancellations/refunds/location/currency | Reporting suite and matrix list coverage. | PASS/PARTIAL | Known staging dataset and cross-check against dashboard/mobile. |
| Performance split/timing logs/auto-refresh | Reporting performance tests and headers/logs exist. | PASS/PARTIAL | Staging timing review against real dataset and targets. |
| Dashboard colors/date pickers/quick actions | UI exists. | PARTIAL | Browser visual QA. |
| Leaderboards contrast/banner/readability | Leaderboard tests pass. | PASS/PARTIAL | Desktop/mobile visual QA. |

## Phase 9: React Native / Expo

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Owner workspace/dashboard/schedule/clients/reports/inbox/store/payments/marketing/social/forms | Mobile route/type/lint tests pass. | PARTIAL | EAS build and physical iPhone/Android owner QA. |
| Teacher schedule/class details/clients/notes/inbox/reports/class flows/social/Growth | Route/gate tests pass. | PARTIAL | Device QA with teacher credentials and feature toggles. |
| Client bookings/plans/store/inbox/profile/forms | Client store/vault/compliance tests pass. | PARTIAL | Device QA with client credentials. |
| Feature gates/branding/typography/privacy/terms/push/multi-Stripe | Mobile tests cover several gates and links. | PARTIAL/BLOCKED | EAS builds, push token/tap routing, device QA, multi-currency bootstrap QA. |
| EAS iOS/Android preview and production builds | Not run. | BLOCKED | Requires Expo/EAS credentials and release approval. |

## Phase 10: Swift iOS

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Live bootstrap/auth/session/role nav/feature flags/branding/links | Swift foundation tests/build and CI smoke pass. | PASS/PARTIAL | Simulator visual QA and physical iPhone QA. |
| Schedule/reports/inbox/class flows/store/payments/handoff | Foundation/navigation exists. | PARTIAL | Role-path QA and web handoff verification. |
| Bundle/icon/splash/privacy/terms/support/deletion/review notes | Compliance docs and metadata wiring exist. | PARTIAL | Apple private/TestFlight setup and review packet. |
| Swift build/test | `swift build` and `swift test` pass. | PASS | Rerun after Swift changes. |
| Local iOS simulator build | Blocked by local CoreSimulator/Xcode mismatch. | BLOCKED | Update Xcode/iOS 26.5 simulator components or rely on GitHub CI until fixed. |
| Physical iPhone/TestFlight/private distribution | Not run. | BLOCKED | Requires Apple/devices/human approval. |

## Phase 11: HQ Onboarding And App Generation

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Studio creation/migration source/branding/typography/app config/readiness checklist | Manifest/app package dry-runs pass for demo studio. | PASS/PARTIAL | Real studio onboarding QA with actual locations, staff, Stripe, email, social, app config. |
| Manifest, Expo env/config, Swift plist/xcconfig, assets, release brief, status | Dry-run scripts pass and docs record commands. | PASS/PARTIAL | Generate real artifacts when studio data is final. |
| Current staff can onboard without tribal knowledge | Docs/checklists improved. | PARTIAL | Human dry-run with real studio and migration data. |
| Competitor/member import automation | Not currently launch-certified. | FUTURE/PARTIAL | Future goal unless user makes import automation part of immediate launch. |

## Provider, Device, Manual, And Production Gates

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Authenticated staging role QA | Preview unauth smoke passes; authenticated checks skipped. | BLOCKED | Provide HQ/owner/teacher/client/demo/embed credentials/cookies. |
| Stripe test mode with webhooks | Local logic/webhook coverage only. | BLOCKED | Configure staging Stripe webhook and two connected test accounts. |
| Double Stripe GBP/EUR live-certification | Runbook exists; logic tests pass. | BLOCKED | Execute NI/GBP and Ireland/EUR runbook end to end. |
| Resend delivery/inbound replies | Email routing tests pass. | BLOCKED | Provide verified staging domain/inbound route/test inboxes. |
| Twilio SMS send/reply | Consent/STOP logic tests pass. | BLOCKED | Provide Twilio credentials, webhook, and test phone numbers. |
| Instagram/TikTok live OAuth/webhooks | Feature gates exist. | BLOCKED | Provide provider app credentials/webhook setup. |
| Expo push delivery | Not run. | BLOCKED | Provide Expo credentials and physical devices. |
| Real iPhone/Android QA | Not run. | BLOCKED | Run EAS preview builds on devices. |
| Swift physical iPhone/private release | Not run. | BLOCKED | Apple signing/TestFlight/private release setup. |
| Production SQL/RLS | Not touched. | BLOCKED | Explicit production approval and production DB URL. |
| Production smoke and 24h logs | Not run. | BLOCKED | Only after staging/provider/device gates pass. |

## Minimal Next Actions Before Any Live Dual-Currency Studio

1. Merge PR #185 to `staging` only after explicit approval.
2. Rerun SQL/RLS verifier against staging after merge.
3. Seed or provide authenticated HQ, owner, teacher, client, demo, public booking, mobile, and embed test access.
4. Configure two Stripe connected test accounts: Northern Ireland/GBP and Ireland/EUR.
5. Execute `docs/dual-location-gbp-eur-stripe-qa-runbook.md`.
6. Verify Resend and Twilio delivery/reply behavior.
7. Run authenticated staging browser QA for feature gates, booking, forms, store, marketing, inbox, and reports.
8. Run React Native iPhone/Android and Swift iPhone QA.
9. Decide whether competitor import automation is required for this studio launch or becomes the next goal.
10. Only then consider production SQL/RLS, production deploy, production smoke, and 24-hour log monitoring.
